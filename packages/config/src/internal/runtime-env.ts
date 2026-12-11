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
  "MCP_PUBLIC_ORIGIN",
  "WORKFLOWS_INTERNAL_BASE_URL",
  "LOG_LEVEL",
  "OTEL_SERVICE_NAME",
  "DATABASE_URL",
  "INNGEST_EVENT_KEY",
  "HEALTHCHECK_TOKEN",
  "INTERNAL_SERVICE_TOKEN",
  "SENDING_RELEASE_ENABLED",
  "EXA_SEARCH_AVAILABLE",
  "TRIAGE_INBOX_ENABLED",
  "TRIAGE_CLASSIFIER_ENABLED",
  "TRIAGE_REPLY_SEND_ENABLED",
  "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "SLACK_SIGNING_SECRET",
  "HEYREACH_WORKSPACE_ID",
  "HEYREACH_API_KEY",
  "HEYREACH_CONNECTION_ENABLED",
  "HEYREACH_MANUAL_REPLY_ENABLED",
  "SLACK_BOT_TOKEN",
  "OPENAI_API_KEY",
  "CALCOM_TOKEN_ENCRYPTION_KEY",
  "CALCOM_OAUTH_CLIENT_ID",
  "CALCOM_OAUTH_CLIENT_SECRET",
  "CALENDLY_TOKEN_ENCRYPTION_KEY",
  "CALENDLY_OAUTH_CLIENT_ID",
  "CALENDLY_OAUTH_CLIENT_SECRET",
  "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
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
  "MCP_CONNECT_ENABLED",
  "MCP_PUBLIC_ORIGIN",
  "MCP_OAUTH_REDIRECT_ALLOWLIST",
  "LOG_LEVEL",
  "OTEL_SERVICE_NAME",
  "WORKER_DATABASE_URL",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "INNGEST_SIGNING_KEY_FALLBACK",
  "OPENAI_API_KEY",
  "SND06_INACTIVE_CAMPAIGN_ENABLED",
  "SENDING_RELEASE_ENABLED",
  "SENDING_AUTHORITY_POLICY",
  "SENDING_SCOPED_GRANT_ID",
  "TRIAGE_REPLY_DRILL_SEND_ID",
  "TRIAGE_REPLY_DRILL_EXPIRES_AT",
  "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
  "CONTACT_ENRICHMENT_ENABLED",
  "TRIAGE_CLASSIFIER_ENABLED",
  "TRIAGE_REPLY_SEND_ENABLED",
  "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
  "HEALTHCHECK_TOKEN",
  "INTERNAL_SERVICE_TOKEN",
  "INSTANTLY_API_KEY",
  "INSTANTLY_WEBHOOK_SECRET",
  "CRUSTDATA_API_KEY",
  "EXA_API_KEY",
  "MARKET_REFRESH_ENABLED",
  "TALENT_INTELLIGENCE_ENABLED",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "HEYREACH_WORKSPACE_ID",
  "HEYREACH_API_KEY",
  "HEYREACH_CONNECTION_ENABLED",
  "HEYREACH_PREPARATION_ENABLED",
  "HEYREACH_INBOX_ENABLED",
  "HEYREACH_CONTROLS_ENABLED",
  "HEYREACH_DELIVERY_ENABLED",
  "HEYREACH_MANUAL_REPLY_ENABLED",
  "SLACK_BOT_TOKEN",
  "SLACK_CORE_MEMBER_USER_IDS",
  "SLACK_INTERESTED_REPLY_CHANNEL_ID",
  "SLACK_BOOKING_ALERT_CHANNEL_ID",
  "SLACK_SEARCH_REQUEST_CHANNEL_ID",
  "SLACK_SIGNING_SECRET",
  "CALCOM_TOKEN_ENCRYPTION_KEY",
  "CALCOM_OAUTH_CLIENT_ID",
  "CALCOM_OAUTH_CLIENT_SECRET",
  "CALENDLY_TOKEN_ENCRYPTION_KEY",
  "CALENDLY_OAUTH_CLIENT_ID",
  "CALENDLY_OAUTH_CLIENT_SECRET",
  "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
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

const webServerSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  APP_ORIGIN: nonEmptyStringSchema,
  WORKFLOWS_ORIGIN: nonEmptyStringSchema,
  MCP_PUBLIC_ORIGIN: optionalStringSchema,
  WORKFLOWS_INTERNAL_BASE_URL: nonEmptyStringSchema,
  LOG_LEVEL: logLevelSchema,
  OTEL_SERVICE_NAME: z.literal("provena-web"),
  DATABASE_URL: nonEmptyStringSchema,
  INNGEST_EVENT_KEY: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  INTERNAL_SERVICE_TOKEN: nonEmptyStringSchema,
  SENDING_RELEASE_ENABLED: optionalEnabledSchema,
  EXA_SEARCH_AVAILABLE: optionalEnabledSchema,
  TRIAGE_INBOX_ENABLED: optionalEnabledSchema,
  TRIAGE_CLASSIFIER_ENABLED: optionalEnabledSchema,
  TRIAGE_REPLY_SEND_ENABLED: optionalEnabledSchema,
  AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: optionalEnabledSchema,
  SLACK_CLIENT_APPROVAL_ENABLED: optionalEnabledSchema,
  SLACK_SIGNING_SECRET: optionalStringSchema,
  HEYREACH_WORKSPACE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/u)
      .optional(),
  ),
  HEYREACH_API_KEY: optionalStringSchema,
  HEYREACH_CONNECTION_ENABLED: optionalEnabledSchema,
  HEYREACH_MANUAL_REPLY_ENABLED: optionalEnabledSchema,
  SLACK_BOT_TOKEN: optionalStringSchema,
  OPENAI_API_KEY: optionalStringSchema,
  CALCOM_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  CALCOM_OAUTH_CLIENT_ID: optionalStringSchema,
  CALCOM_OAUTH_CLIENT_SECRET: optionalStringSchema,
  CALENDLY_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  CALENDLY_OAUTH_CLIENT_ID: optionalStringSchema,
  CALENDLY_OAUTH_CLIENT_SECRET: optionalStringSchema,
  GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: optionalStringSchema,
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: optionalStringSchema,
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
  MCP_CONNECT_ENABLED: optionalEnabledSchema,
  MCP_PUBLIC_ORIGIN: optionalStringSchema,
  MCP_OAUTH_REDIRECT_ALLOWLIST: optionalStringSchema,
  LOG_LEVEL: logLevelSchema,
  OTEL_SERVICE_NAME: z.literal("provena-workflows"),
  WORKER_DATABASE_URL: nonEmptyStringSchema,
  INNGEST_EVENT_KEY: nonEmptyStringSchema,
  INNGEST_SIGNING_KEY: nonEmptyStringSchema,
  INNGEST_SIGNING_KEY_FALLBACK: optionalStringSchema,
  OPENAI_API_KEY: optionalStringSchema,
  SND06_INACTIVE_CAMPAIGN_ENABLED: optionalEnabledSchema,
  SENDING_RELEASE_ENABLED: optionalEnabledSchema,
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: optionalEnabledSchema,
  CONTACT_ENRICHMENT_ENABLED: optionalEnabledSchema,
  TRIAGE_CLASSIFIER_ENABLED: optionalEnabledSchema,
  TRIAGE_REPLY_SEND_ENABLED: optionalEnabledSchema,
  AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: optionalEnabledSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  INTERNAL_SERVICE_TOKEN: nonEmptyStringSchema,
  INSTANTLY_API_KEY: optionalStringSchema,
  INSTANTLY_WEBHOOK_SECRET: optionalStringSchema,
  CRUSTDATA_API_KEY: optionalStringSchema,
  EXA_API_KEY: optionalStringSchema,
  MARKET_REFRESH_ENABLED: optionalEnabledSchema,
  TALENT_INTELLIGENCE_ENABLED: optionalEnabledSchema,
  SLACK_CLIENT_APPROVAL_ENABLED: optionalEnabledSchema,
  HEYREACH_WORKSPACE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/u)
      .optional(),
  ),
  HEYREACH_API_KEY: optionalStringSchema,
  HEYREACH_CONNECTION_ENABLED: optionalEnabledSchema,
  HEYREACH_PREPARATION_ENABLED: optionalEnabledSchema,
  HEYREACH_INBOX_ENABLED: optionalEnabledSchema,
  HEYREACH_CONTROLS_ENABLED: optionalEnabledSchema,
  HEYREACH_DELIVERY_ENABLED: optionalEnabledSchema,
  HEYREACH_MANUAL_REPLY_ENABLED: optionalEnabledSchema,
  SLACK_BOT_TOKEN: optionalStringSchema,
  SLACK_CORE_MEMBER_USER_IDS: optionalStringSchema,
  SLACK_INTERESTED_REPLY_CHANNEL_ID: optionalStringSchema,
  SLACK_BOOKING_ALERT_CHANNEL_ID: optionalStringSchema,
  SLACK_SEARCH_REQUEST_CHANNEL_ID: optionalStringSchema,
  SLACK_SIGNING_SECRET: optionalStringSchema,
  CALCOM_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  CALCOM_OAUTH_CLIENT_ID: optionalStringSchema,
  CALCOM_OAUTH_CLIENT_SECRET: optionalStringSchema,
  CALENDLY_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  CALENDLY_OAUTH_CLIENT_ID: optionalStringSchema,
  CALENDLY_OAUTH_CLIENT_SECRET: optionalStringSchema,
  GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: optionalStringSchema,
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: optionalStringSchema,
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: optionalStringSchema,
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
  /**
   * `MCP_PUBLIC_ORIGIN`: the public origin of the MCP connector, a bare origin
   * with no path. The client connect page advertises `<origin>/mcp`. Unset, the
   * page and the invite command fail closed as unavailable.
   */
  readonly mcpPublicOrigin?: string;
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
  /**
   * Exact-`1` `EXA_SEARCH_AVAILABLE` opens the `exa_search` runtime gate for the
   * agent's paid search proposals. The web cannot see `EXA_API_KEY`, so this
   * non-secret flag states that the workers can run a search; the confirm action
   * still refuses when it is off, and a worker without the key cannot spend.
   */
  readonly exaSearchAvailable: boolean;
  /** Exact-`1` `TRIAGE_INBOX_ENABLED` opens the Triage tab, badge and actions. */
  readonly triageInboxEnabled: boolean;
  /**
   * Exact-`1` `TRIAGE_CLASSIFIER_ENABLED`, the same decision the workers read.
   * Web passes it to Classify again because the database cannot read it.
   */
  readonly triageClassifierEnabled: boolean;
  /**
   * Exact-`1` `TRIAGE_REPLY_SEND_ENABLED`, the same switch the workers read.
   * Web passes it to `request_triage_reply_send`, which refuses
   * `reply_send_disabled` while it is off.
   */
  readonly triageReplySendEnabled: boolean;
  /**
   * Exact-`1` `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED`, the same switch the workers read. While it
   * is off the move of a Role to the `role_personas` persona mode is refused before the database is
   * reached.
   */
  readonly autonomousSourcingRolePersonasEnabled: boolean;
  /**
   * Exact-`1` `SLACK_CLIENT_APPROVAL_ENABLED`, the same switch the workers
   * read. With it on, web must hold both `SLACK_SIGNING_SECRET` for the
   * ingress routes and `SLACK_BOT_TOKEN` for the interactive replies.
   */
  readonly slackClientApprovalEnabled: boolean;
  readonly slackSigningSecret?: string;
  /** Worker/server-only HeyReach credential for connection and status operations. */
  readonly heyReachApiKey?: string;
  /** Canonical positive identifier of the workspace scoped to this credential. */
  readonly heyReachWorkspaceId?: string;
  /** Exact-`1` gate for account login mutations. Requires the HeyReach key. */
  readonly heyReachConnectionEnabled: boolean;
  /** Exact-`1` gate for manual LinkedIn replies from Triage through the
   * original sender's account. Independent of every other HeyReach gate. */
  readonly heyReachManualReplyEnabled: boolean;
  readonly slackBotToken?: string;
  /**
   * The key for the agent chat turn, the only model call web makes. Unset, the
   * chat route refuses before it writes anything. Spend stays blocked until an
   * environment activates the `agent_chat_turn` prompt.
   */
  readonly openAiApiKey?: string;
  /**
   * `CALCOM_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM key
   * for every stored cal.com secret. Unset, cal.com connections are not
   * offered and the worker settles nothing.
   */
  readonly calcomTokenEncryptionKey?: string;
  /**
   * `CALCOM_OAUTH_CLIENT_ID` and `CALCOM_OAUTH_CLIENT_SECRET`, always set
   * together. With them the connect page offers cal.com OAuth; without them it
   * offers only a pasted API key.
   */
  readonly calcomOAuth?: Readonly<{ clientId: string; clientSecret: string }>;
  /**
   * `CALENDLY_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM key
   * for every stored Calendly token and webhook signing key.
   */
  readonly calendlyTokenEncryptionKey?: string;
  /**
   * `CALENDLY_OAUTH_CLIENT_ID` and `CALENDLY_OAUTH_CLIENT_SECRET`, always set
   * together and only with the Calendly key. Calendly connects by OAuth alone,
   * so without them Calendly is not offered.
   */
  readonly calendlyOAuth?: Readonly<{ clientId: string; clientSecret: string }>;
  /**
   * `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM
   * key for every stored Google Calendar token and channel token. Unset,
   * Google Calendar connections are not offered and the worker syncs nothing.
   */
  readonly googleCalendarTokenEncryptionKey?: string;
  /**
   * `GOOGLE_CALENDAR_OAUTH_CLIENT_ID` and `GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET`,
   * always set together. Without them the connect page does not offer Google
   * Calendar.
   */
  readonly googleCalendarOAuth?: Readonly<{
    clientId: string;
    clientSecret: string;
  }>;
  readonly sentryDsn?: string;
  readonly otelExporterOtlpTracesEndpoint?: string;
  readonly otelExporterOtlpHeaders?: string;
  readonly inngestDev: boolean;
  readonly inngestBaseUrl?: string;
}

export interface McpConnectConfig {
  /** A bare origin: the issuer, and with `/mcp` the one resource a token is bound to. */
  readonly publicOrigin: string;
  /** https URLs matched exactly, and portless loopback http URLs matched on any port. */
  readonly redirectAllowlist: readonly string[];
}

export interface WorkflowsConfig
  extends ScopedSendingRuntimeConfig, TriageReplyDrillConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly appOrigin: string;
  readonly workflowsOrigin?: string;
  /**
   * Present only when `MCP_CONNECT_ENABLED` is exactly `1`, which also needs
   * `MCP_PUBLIC_ORIGIN` and a non-empty `MCP_OAUTH_REDIRECT_ALLOWLIST`. Unset,
   * every OAuth and discovery route answers 404 and nothing is stored.
   */
  readonly mcpConnect?: McpConnectConfig;
  readonly logLevel: "debug" | "info" | "warn";
  readonly otelServiceName: "provena-workflows";
  readonly workerDatabaseUrl: string;
  readonly inngestEventKey: string;
  readonly inngestSigningKey: string;
  readonly inngestSigningKeyFallback?: string;
  readonly openAiApiKey?: string;
  readonly snd06InactiveCampaignEnabled: boolean;
  readonly sendingReleaseEnabled: boolean;
  readonly instantlyProviderExecutionEnabled: boolean;
  readonly contactEnrichmentEnabled: boolean;
  /**
   * Exact-`1` `TRIAGE_CLASSIFIER_ENABLED`. Intake passes it to
   * `accept_reply_handoff`, which requests a classification only when it is
   * on; acceptance itself never depends on it. With the shared OpenAI key it
   * also selects the real reply classifier for `classify-reply-v1` and the real
   * message drafter for `generate-message-draft-v1`.
   */
  readonly triageClassifierEnabled: boolean;
  /**
   * Exact-`1` `TRIAGE_REPLY_SEND_ENABLED`. With `INSTANTLY_API_KEY` and
   * `INSTANTLY_PROVIDER_EXECUTION_ENABLED` it selects the Instantly reply-send
   * adapter for `send-triage-reply-v1` and the ambiguity settlement step;
   * otherwise neither claims a send nor reads provider history.
   */
  readonly triageReplySendEnabled: boolean;
  /**
   * Exact-`1` `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED`, the same switch web reads. No worker job
   * reads it yet.
   */
  readonly autonomousSourcingRolePersonasEnabled: boolean;
  readonly healthcheckToken: string;
  readonly internalServiceToken: string;
  readonly instantlyApiKey?: string;
  readonly instantlyWebhookSecret?: string;
  /**
   * Selects the Crustdata adapters. With `TALENT_INTELLIGENCE_ENABLED` it also lets
   * `refresh-market-company-enrichment-v1` make its monthly paid call for each tracked company, and
   * `run-role-talent-study-v1` its one paid search for each role study.
   */
  readonly crustDataApiKey?: string;
  /**
   * `EXA_API_KEY` alone selects the Exa people and company search adapters;
   * they have no separate gate. Unset, both answer `provider_not_configured`.
   * Only the daily market refresh also needs `MARKET_REFRESH_ENABLED`.
   */
  readonly exaApiKey?: string;
  /**
   * Exact-`1` `MARKET_REFRESH_ENABLED`. With `EXA_API_KEY` it lets the daily
   * market refresh queue and send Exa company lookups, which spend money
   * unattended against the market's daily cap; otherwise the refresh ends as
   * `configuration_unavailable` and sends nothing.
   */
  readonly marketRefreshEnabled: boolean;
  /**
   * Exact-`1` `TALENT_INTELLIGENCE_ENABLED`. Without it
   * `reserveTalentIntelligenceSpend` answers `gate_closed`, so no talent
   * intelligence job makes a paid call; jobs that compute from stored data run.
   * With `CRUSTDATA_API_KEY` it also lets `refresh-market-company-enrichment-v1`
   * enrich tracked companies and `run-role-talent-study-v1` run its studies, which otherwise answer
   * `configuration_unavailable`.
   */
  readonly talentIntelligenceEnabled: boolean;
  /**
   * Exact-`1` `SLACK_CLIENT_APPROVAL_ENABLED`. With `SLACK_BOT_TOKEN` it
   * selects the Slack Web API client for the Slack workers; otherwise every
   * Slack call answers `provider_not_configured`.
   */
  readonly slackClientApprovalEnabled: boolean;
  /** Worker/server-only HeyReach credential for connection and status operations. */
  readonly heyReachApiKey?: string;
  /** Canonical positive identifier of the workspace scoped to this credential. */
  readonly heyReachWorkspaceId?: string;
  /** Exact-`1` gate for account login mutations. Requires the HeyReach key. */
  readonly heyReachConnectionEnabled: boolean;
  /** Permits inactive campaign preparation only. Requires the configured key and workspace. */
  readonly heyReachPreparationEnabled: boolean;
  /** Exact-`1` scoped polling gate. Requires the configured HeyReach key and workspace. */
  readonly heyReachInboxEnabled: boolean;
  /** Exact-`1` remote negative-control gate (stop, pause, readback). Requires the
   * key and workspace; independent of preparation and every sending gate. */
  readonly heyReachControlsEnabled: boolean;
  /** Exact-`1` positive LinkedIn delivery gate (one-lead import, campaign Start,
   * delivery readback). Requires the key and workspace; independent of every
   * other HeyReach gate. Database authority, budgets and the calendar-proof
   * fence still refuse every effect while it is on. */
  readonly heyReachDeliveryEnabled: boolean;
  /** Exact-`1` gate for manual LinkedIn replies from Triage through the
   * original sender's account. Independent of every other HeyReach gate. */
  readonly heyReachManualReplyEnabled: boolean;
  readonly slackBotToken?: string;
  /** Ordered Thar, Hayk, Shivam user IDs in the bot's own Slack workspace. */
  readonly slackCoreMemberUserIds?: readonly string[];
  /**
   * `SLACK_INTERESTED_REPLY_CHANNEL_ID`: the one internal Provena channel
   * `notify-interested-reply-v1` posts to. Unset, every alert is settled as
   * skipped and nothing is sent. It does not depend on
   * `SLACK_CLIENT_APPROVAL_ENABLED`; it needs `SLACK_BOT_TOKEN`.
   */
  readonly slackInterestedReplyChannelId?: string;
  /**
   * `SLACK_BOOKING_ALERT_CHANNEL_ID`: the internal Provena channel
   * `notify-calcom-booking-v1` posts booked and cancelled alerts to. It may
   * name the interested-reply channel. Unset, every alert is settled as
   * skipped and nothing is sent; it needs `SLACK_BOT_TOKEN`.
   */
  readonly slackBookingAlertChannelId?: string;
  /** Private internal Slack channel for public landing-page requests. */
  readonly slackSearchRequestChannelId?: string;
  readonly slackSigningSecret?: string;
  /**
   * `CALCOM_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM key
   * for every stored cal.com secret. Unset, cal.com connections are not
   * offered and the worker settles nothing.
   */
  readonly calcomTokenEncryptionKey?: string;
  /**
   * `CALCOM_OAUTH_CLIENT_ID` and `CALCOM_OAUTH_CLIENT_SECRET`, always set
   * together. With them the connect page offers cal.com OAuth; without them it
   * offers only a pasted API key.
   */
  readonly calcomOAuth?: Readonly<{ clientId: string; clientSecret: string }>;
  /**
   * `CALENDLY_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM key
   * for every stored Calendly token and webhook signing key.
   */
  readonly calendlyTokenEncryptionKey?: string;
  /**
   * `CALENDLY_OAUTH_CLIENT_ID` and `CALENDLY_OAUTH_CLIENT_SECRET`, always set
   * together and only with the Calendly key. Calendly connects by OAuth alone,
   * so without them Calendly is not offered.
   */
  readonly calendlyOAuth?: Readonly<{ clientId: string; clientSecret: string }>;
  /**
   * `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY`: 32 bytes in base64, the AES-256-GCM
   * key for every stored Google Calendar token and channel token. Unset,
   * Google Calendar connections are not offered and the worker syncs nothing.
   */
  readonly googleCalendarTokenEncryptionKey?: string;
  /**
   * `GOOGLE_CALENDAR_OAUTH_CLIENT_ID` and `GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET`,
   * always set together. Without them the connect page does not offer Google
   * Calendar.
   */
  readonly googleCalendarOAuth?: Readonly<{
    clientId: string;
    clientSecret: string;
  }>;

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
      localAlternativePorts: ["8388"],
      requireOriginShape: true,
    }),
  );
}

/**
 * The Slack client-approval gate is a release decision, so a secret may sit
 * configured while it is off; the gate on without its secrets would fail at the
 * first Slack request instead of at startup, so it is refused here by name.
 */
function validateSlackClientApproval(
  appEnv: AppEnv,
  enabled: "1" | undefined,
  secrets: Readonly<Record<string, string | undefined>>,
  issues: ConfigIssue[],
): void {
  for (const [path, value] of Object.entries(secrets)) {
    if (value === undefined) {
      if (enabled === "1") {
        issues.push(
          configIssue(path, "is required with SLACK_CLIENT_APPROVAL_ENABLED"),
        );
      }
      continue;
    }
    pushIssue(issues, rejectPlaceholder(appEnv, path, value));
  }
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
        localAlternativePorts: ["3100"],
        requireOriginShape: true,
      }),
    );
  }
  validateTelemetry(appEnv, sentryDsn, otlpEndpoint, otlpHeaders, issues);
}

type CalcomEnvironment = Readonly<{
  CALCOM_TOKEN_ENCRYPTION_KEY?: string | undefined;
  CALCOM_OAUTH_CLIENT_ID?: string | undefined;
  CALCOM_OAUTH_CLIENT_SECRET?: string | undefined;
}>;

type CalendlyEnvironment = Readonly<{
  CALENDLY_TOKEN_ENCRYPTION_KEY?: string | undefined;
  CALENDLY_OAUTH_CLIENT_ID?: string | undefined;
  CALENDLY_OAUTH_CLIENT_SECRET?: string | undefined;
}>;

type BookingOAuth = Readonly<{ clientId: string; clientSecret: string }>;

type GoogleCalendarEnvironment = Readonly<{
  GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY?: string | undefined;
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID?: string | undefined;
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET?: string | undefined;
}>;

/** 32 bytes of standard base64; the same check the cal.com cipher applies. */
function isTokenEncryptionKey(value: string): boolean {
  return (
    /^[A-Za-z0-9+/]{43}=$/u.test(value) &&
    Buffer.from(value, "base64").byteLength === 32
  );
}

const maximumMcpRedirectAllowlistEntries = 20;
const loopbackAllowlistHosts: readonly string[] = [
  "127.0.0.1",
  "localhost",
  "[::1]",
];

/** One allow-list entry: https, or a portless loopback http URL with a path. */
function isMcpRedirectAllowlistEntry(entry: string): boolean {
  if (/[\s*#?]/u.test(entry) || entry.length > 2048) return false;
  const url = parseAbsoluteUrl(entry);
  if (url === undefined || url.username !== "" || url.password !== "") {
    return false;
  }
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    loopbackAllowlistHosts.includes(url.hostname) &&
    url.port === "" &&
    url.pathname.length > 1 &&
    entry === `http://${url.hostname}${url.pathname}`
  );
}

/**
 * The connector's OAuth switch. Exactly `1` turns it on and then needs its
 * public origin and its redirect allow-list; any other value fails parsing by
 * name. The two other values are validated whenever they are set, so a bad
 * value never waits for the gate to reveal itself.
 */
function parseMcpConnect(
  parsed: {
    readonly APP_ENV: AppEnv;
    readonly MCP_CONNECT_ENABLED?: "1" | undefined;
    readonly MCP_PUBLIC_ORIGIN?: string | undefined;
    readonly MCP_OAUTH_REDIRECT_ALLOWLIST?: string | undefined;
  },
  issues: ConfigIssue[],
): McpConnectConfig | undefined {
  const enabled = parsed.MCP_CONNECT_ENABLED === "1";
  if (parsed.MCP_PUBLIC_ORIGIN === undefined) {
    if (enabled) {
      issues.push(
        configIssue(
          "MCP_PUBLIC_ORIGIN",
          "is required with MCP_CONNECT_ENABLED",
        ),
      );
    }
  } else {
    pushIssue(
      issues,
      validateEnvironmentUrl(parsed.MCP_PUBLIC_ORIGIN, {
        path: "MCP_PUBLIC_ORIGIN",
        appEnv: parsed.APP_ENV,
        localPort: "3001",
        localAlternativePorts: ["3103"],
        requireOriginShape: true,
      }),
    );
  }

  let redirectAllowlist: readonly string[] | undefined;
  if (parsed.MCP_OAUTH_REDIRECT_ALLOWLIST === undefined) {
    if (enabled) {
      issues.push(
        configIssue(
          "MCP_OAUTH_REDIRECT_ALLOWLIST",
          "is required with MCP_CONNECT_ENABLED",
        ),
      );
    }
  } else {
    const entries = parsed.MCP_OAUTH_REDIRECT_ALLOWLIST.split(",").map(
      (entry) => entry.trim(),
    );
    if (
      entries.length > maximumMcpRedirectAllowlistEntries ||
      !entries.every(isMcpRedirectAllowlistEntry)
    ) {
      issues.push(
        configIssue(
          "MCP_OAUTH_REDIRECT_ALLOWLIST",
          `must be at most ${maximumMcpRedirectAllowlistEntries} comma-separated https URLs or portless loopback http URLs with a path, with no query, fragment, userinfo or wildcard`,
        ),
      );
    } else {
      redirectAllowlist = Object.freeze([...new Set(entries)]);
    }
  }

  return enabled &&
    parsed.MCP_PUBLIC_ORIGIN !== undefined &&
    redirectAllowlist !== undefined
    ? Object.freeze({
        publicOrigin: parsed.MCP_PUBLIC_ORIGIN,
        redirectAllowlist,
      })
    : undefined;
}

/**
 * A booking provider's token key and OAuth client pair: the key must be 32
 * bytes of base64, the pair is set together or not at all, and the pair needs
 * the key that encrypts what its OAuth exchange returns.
 */
function validateBookingProvider(
  names: Readonly<{
    provider: string;
    key: string;
    clientId: string;
    clientSecret: string;
  }>,
  values: Readonly<{
    key: string | undefined;
    clientId: string | undefined;
    clientSecret: string | undefined;
  }>,
  issues: ConfigIssue[],
): void {
  if (values.key !== undefined && !isTokenEncryptionKey(values.key))
    issues.push(configIssue(names.key, "must be 32 bytes encoded as base64"));
  if ((values.clientId === undefined) !== (values.clientSecret === undefined))
    issues.push(
      configIssue(
        values.clientId === undefined ? names.clientId : names.clientSecret,
        "must be set together with its OAuth pair",
      ),
    );
  if (
    (values.clientId !== undefined || values.clientSecret !== undefined) &&
    values.key === undefined
  )
    issues.push(
      configIssue(
        names.key,
        `is required when ${names.provider} OAuth is configured`,
      ),
    );
}

function bookingOAuth(
  clientId: string | undefined,
  clientSecret: string | undefined,
): BookingOAuth | undefined {
  return clientId === undefined || clientSecret === undefined
    ? undefined
    : Object.freeze({ clientId, clientSecret });
}

function validateCalcom(
  parsed: CalcomEnvironment,
  issues: ConfigIssue[],
): void {
  validateBookingProvider(
    {
      provider: "cal.com",
      key: "CALCOM_TOKEN_ENCRYPTION_KEY",
      clientId: "CALCOM_OAUTH_CLIENT_ID",
      clientSecret: "CALCOM_OAUTH_CLIENT_SECRET",
    },
    {
      key: parsed.CALCOM_TOKEN_ENCRYPTION_KEY,
      clientId: parsed.CALCOM_OAUTH_CLIENT_ID,
      clientSecret: parsed.CALCOM_OAUTH_CLIENT_SECRET,
    },
    issues,
  );
}

function calcomConfig(parsed: CalcomEnvironment): Readonly<{
  calcomTokenEncryptionKey?: string;
  calcomOAuth?: BookingOAuth;
}> {
  const oauth = bookingOAuth(
    parsed.CALCOM_OAUTH_CLIENT_ID,
    parsed.CALCOM_OAUTH_CLIENT_SECRET,
  );
  return {
    ...(parsed.CALCOM_TOKEN_ENCRYPTION_KEY === undefined
      ? {}
      : { calcomTokenEncryptionKey: parsed.CALCOM_TOKEN_ENCRYPTION_KEY }),
    ...(oauth === undefined ? {} : { calcomOAuth: oauth }),
  };
}

function validateCalendly(
  parsed: CalendlyEnvironment,
  issues: ConfigIssue[],
): void {
  validateBookingProvider(
    {
      provider: "Calendly",
      key: "CALENDLY_TOKEN_ENCRYPTION_KEY",
      clientId: "CALENDLY_OAUTH_CLIENT_ID",
      clientSecret: "CALENDLY_OAUTH_CLIENT_SECRET",
    },
    {
      key: parsed.CALENDLY_TOKEN_ENCRYPTION_KEY,
      clientId: parsed.CALENDLY_OAUTH_CLIENT_ID,
      clientSecret: parsed.CALENDLY_OAUTH_CLIENT_SECRET,
    },
    issues,
  );
}

function calendlyConfig(parsed: CalendlyEnvironment): Readonly<{
  calendlyTokenEncryptionKey?: string;
  calendlyOAuth?: BookingOAuth;
}> {
  const oauth = bookingOAuth(
    parsed.CALENDLY_OAUTH_CLIENT_ID,
    parsed.CALENDLY_OAUTH_CLIENT_SECRET,
  );
  return {
    ...(parsed.CALENDLY_TOKEN_ENCRYPTION_KEY === undefined
      ? {}
      : { calendlyTokenEncryptionKey: parsed.CALENDLY_TOKEN_ENCRYPTION_KEY }),
    ...(oauth === undefined ? {} : { calendlyOAuth: oauth }),
  };
}

function validateGoogleCalendar(
  parsed: GoogleCalendarEnvironment,
  issues: ConfigIssue[],
): void {
  validateBookingProvider(
    {
      provider: "Google Calendar",
      key: "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
      clientId: "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
      clientSecret: "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
    },
    {
      key: parsed.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY,
      clientId: parsed.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
      clientSecret: parsed.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
    },
    issues,
  );
}

function googleCalendarConfig(parsed: GoogleCalendarEnvironment): Readonly<{
  googleCalendarTokenEncryptionKey?: string;
  googleCalendarOAuth?: BookingOAuth;
}> {
  const oauth = bookingOAuth(
    parsed.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
    parsed.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
  );
  return {
    ...(parsed.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY === undefined
      ? {}
      : {
          googleCalendarTokenEncryptionKey:
            parsed.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY,
        }),
    ...(oauth === undefined ? {} : { googleCalendarOAuth: oauth }),
  };
}

export function parseWebServerEnv(environment: Environment): WebServerConfig {
  const scope = "web server";
  const publicConfig = parseWebPublicEnv(environment);
  const parsed = parseSchema(scope, webServerSchema, {
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    APP_ORIGIN: environment.APP_ORIGIN,
    WORKFLOWS_ORIGIN: environment.WORKFLOWS_ORIGIN,
    MCP_PUBLIC_ORIGIN: environment.MCP_PUBLIC_ORIGIN,
    WORKFLOWS_INTERNAL_BASE_URL: environment.WORKFLOWS_INTERNAL_BASE_URL,
    LOG_LEVEL: environment.LOG_LEVEL,
    OTEL_SERVICE_NAME: environment.OTEL_SERVICE_NAME,
    DATABASE_URL: environment.DATABASE_URL,
    INNGEST_EVENT_KEY: environment.INNGEST_EVENT_KEY,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: environment.INTERNAL_SERVICE_TOKEN,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    EXA_SEARCH_AVAILABLE: environment.EXA_SEARCH_AVAILABLE,
    TRIAGE_INBOX_ENABLED: environment.TRIAGE_INBOX_ENABLED,
    TRIAGE_CLASSIFIER_ENABLED: environment.TRIAGE_CLASSIFIER_ENABLED,
    TRIAGE_REPLY_SEND_ENABLED: environment.TRIAGE_REPLY_SEND_ENABLED,
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED:
      environment.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: environment.SLACK_CLIENT_APPROVAL_ENABLED,
    SLACK_SIGNING_SECRET: environment.SLACK_SIGNING_SECRET,
    HEYREACH_WORKSPACE_ID: environment.HEYREACH_WORKSPACE_ID,
    HEYREACH_API_KEY: environment.HEYREACH_API_KEY,
    HEYREACH_CONNECTION_ENABLED: environment.HEYREACH_CONNECTION_ENABLED,
    HEYREACH_MANUAL_REPLY_ENABLED: environment.HEYREACH_MANUAL_REPLY_ENABLED,
    SLACK_BOT_TOKEN: environment.SLACK_BOT_TOKEN,
    OPENAI_API_KEY: environment.OPENAI_API_KEY,
    CALCOM_TOKEN_ENCRYPTION_KEY: environment.CALCOM_TOKEN_ENCRYPTION_KEY,
    CALCOM_OAUTH_CLIENT_ID: environment.CALCOM_OAUTH_CLIENT_ID,
    CALCOM_OAUTH_CLIENT_SECRET: environment.CALCOM_OAUTH_CLIENT_SECRET,
    CALENDLY_TOKEN_ENCRYPTION_KEY: environment.CALENDLY_TOKEN_ENCRYPTION_KEY,
    CALENDLY_OAUTH_CLIENT_ID: environment.CALENDLY_OAUTH_CLIENT_ID,
    CALENDLY_OAUTH_CLIENT_SECRET: environment.CALENDLY_OAUTH_CLIENT_SECRET,
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY:
      environment.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY,
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID:
      environment.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET:
      environment.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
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
      localAlternativePorts: ["3103"],
      requireOriginShape: true,
    }),
  );

  if (parsed.MCP_PUBLIC_ORIGIN !== undefined) {
    pushIssue(
      issues,
      validateEnvironmentUrl(parsed.MCP_PUBLIC_ORIGIN, {
        path: "MCP_PUBLIC_ORIGIN",
        appEnv: parsed.APP_ENV,
        localPort: "3001",
        localAlternativePorts: ["3103"],
        requireOriginShape: true,
      }),
    );
  }

  pushIssue(
    issues,
    validateEnvironmentUrl(parsed.WORKFLOWS_INTERNAL_BASE_URL, {
      path: "WORKFLOWS_INTERNAL_BASE_URL",
      appEnv: parsed.APP_ENV,
      localPort: "3001",
      localAlternativePorts: ["3103"],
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
  if (parsed.HEYREACH_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "HEYREACH_API_KEY",
        parsed.HEYREACH_API_KEY,
      ),
    );
  }
  validateSlackClientApproval(
    parsed.APP_ENV,
    parsed.SLACK_CLIENT_APPROVAL_ENABLED,
    {
      SLACK_SIGNING_SECRET: parsed.SLACK_SIGNING_SECRET,
      SLACK_BOT_TOKEN: parsed.SLACK_BOT_TOKEN,
    },
    issues,
  );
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
  validateLocalInngest(
    parsed.APP_ENV,
    parsed.INNGEST_DEV,
    parsed.INNGEST_BASE_URL,
    issues,
  );
  validateCalcom(parsed, issues);
  validateCalendly(parsed, issues);
  validateGoogleCalendar(parsed, issues);
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    appOrigin: parsed.APP_ORIGIN,
    workflowsOrigin: parsed.WORKFLOWS_ORIGIN,
    ...(parsed.MCP_PUBLIC_ORIGIN === undefined
      ? {}
      : { mcpPublicOrigin: parsed.MCP_PUBLIC_ORIGIN }),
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
    exaSearchAvailable: parsed.EXA_SEARCH_AVAILABLE === "1",
    triageInboxEnabled: parsed.TRIAGE_INBOX_ENABLED === "1",
    triageClassifierEnabled: parsed.TRIAGE_CLASSIFIER_ENABLED === "1",
    triageReplySendEnabled: parsed.TRIAGE_REPLY_SEND_ENABLED === "1",
    autonomousSourcingRolePersonasEnabled:
      parsed.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED === "1",
    slackClientApprovalEnabled: parsed.SLACK_CLIENT_APPROVAL_ENABLED === "1",
    ...(parsed.SLACK_SIGNING_SECRET === undefined
      ? {}
      : { slackSigningSecret: parsed.SLACK_SIGNING_SECRET }),
    ...(parsed.HEYREACH_WORKSPACE_ID === undefined
      ? {}
      : { heyReachWorkspaceId: parsed.HEYREACH_WORKSPACE_ID }),
    heyReachConnectionEnabled: parsed.HEYREACH_CONNECTION_ENABLED === "1",
    heyReachManualReplyEnabled: parsed.HEYREACH_MANUAL_REPLY_ENABLED === "1",
    ...(parsed.HEYREACH_API_KEY === undefined
      ? {}
      : { heyReachApiKey: parsed.HEYREACH_API_KEY }),
    ...(parsed.SLACK_BOT_TOKEN === undefined
      ? {}
      : { slackBotToken: parsed.SLACK_BOT_TOKEN }),
    ...(parsed.OPENAI_API_KEY === undefined
      ? {}
      : { openAiApiKey: parsed.OPENAI_API_KEY }),
    ...calcomConfig(parsed),
    ...calendlyConfig(parsed),
    ...googleCalendarConfig(parsed),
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
    MCP_CONNECT_ENABLED: environment.MCP_CONNECT_ENABLED,
    MCP_PUBLIC_ORIGIN: environment.MCP_PUBLIC_ORIGIN,
    MCP_OAUTH_REDIRECT_ALLOWLIST: environment.MCP_OAUTH_REDIRECT_ALLOWLIST,
    LOG_LEVEL: environment.LOG_LEVEL,
    OTEL_SERVICE_NAME: environment.OTEL_SERVICE_NAME,
    WORKER_DATABASE_URL: environment.WORKER_DATABASE_URL,
    INNGEST_EVENT_KEY: environment.INNGEST_EVENT_KEY,
    INNGEST_SIGNING_KEY: environment.INNGEST_SIGNING_KEY,
    INNGEST_SIGNING_KEY_FALLBACK: environment.INNGEST_SIGNING_KEY_FALLBACK,
    OPENAI_API_KEY: environment.OPENAI_API_KEY,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: environment.CONTACT_ENRICHMENT_ENABLED,
    TRIAGE_CLASSIFIER_ENABLED: environment.TRIAGE_CLASSIFIER_ENABLED,
    TRIAGE_REPLY_SEND_ENABLED: environment.TRIAGE_REPLY_SEND_ENABLED,
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED:
      environment.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: environment.INTERNAL_SERVICE_TOKEN,
    INSTANTLY_API_KEY: environment.INSTANTLY_API_KEY,
    INSTANTLY_WEBHOOK_SECRET: environment.INSTANTLY_WEBHOOK_SECRET,
    CRUSTDATA_API_KEY: environment.CRUSTDATA_API_KEY,
    EXA_API_KEY: environment.EXA_API_KEY,
    MARKET_REFRESH_ENABLED: environment.MARKET_REFRESH_ENABLED,
    TALENT_INTELLIGENCE_ENABLED: environment.TALENT_INTELLIGENCE_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: environment.SLACK_CLIENT_APPROVAL_ENABLED,
    HEYREACH_WORKSPACE_ID: environment.HEYREACH_WORKSPACE_ID,
    HEYREACH_API_KEY: environment.HEYREACH_API_KEY,
    HEYREACH_CONNECTION_ENABLED: environment.HEYREACH_CONNECTION_ENABLED,
    HEYREACH_PREPARATION_ENABLED: environment.HEYREACH_PREPARATION_ENABLED,
    HEYREACH_INBOX_ENABLED: environment.HEYREACH_INBOX_ENABLED,
    HEYREACH_CONTROLS_ENABLED: environment.HEYREACH_CONTROLS_ENABLED,
    HEYREACH_DELIVERY_ENABLED: environment.HEYREACH_DELIVERY_ENABLED,
    HEYREACH_MANUAL_REPLY_ENABLED: environment.HEYREACH_MANUAL_REPLY_ENABLED,
    SLACK_BOT_TOKEN: environment.SLACK_BOT_TOKEN,
    SLACK_CORE_MEMBER_USER_IDS: environment.SLACK_CORE_MEMBER_USER_IDS,
    SLACK_INTERESTED_REPLY_CHANNEL_ID:
      environment.SLACK_INTERESTED_REPLY_CHANNEL_ID,
    SLACK_BOOKING_ALERT_CHANNEL_ID: environment.SLACK_BOOKING_ALERT_CHANNEL_ID,
    SLACK_SEARCH_REQUEST_CHANNEL_ID:
      environment.SLACK_SEARCH_REQUEST_CHANNEL_ID,
    SLACK_SIGNING_SECRET: environment.SLACK_SIGNING_SECRET,
    CALCOM_TOKEN_ENCRYPTION_KEY: environment.CALCOM_TOKEN_ENCRYPTION_KEY,
    CALCOM_OAUTH_CLIENT_ID: environment.CALCOM_OAUTH_CLIENT_ID,
    CALCOM_OAUTH_CLIENT_SECRET: environment.CALCOM_OAUTH_CLIENT_SECRET,
    CALENDLY_TOKEN_ENCRYPTION_KEY: environment.CALENDLY_TOKEN_ENCRYPTION_KEY,
    CALENDLY_OAUTH_CLIENT_ID: environment.CALENDLY_OAUTH_CLIENT_ID,
    CALENDLY_OAUTH_CLIENT_SECRET: environment.CALENDLY_OAUTH_CLIENT_SECRET,
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY:
      environment.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY,
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID:
      environment.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET:
      environment.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
    SENTRY_DSN: environment.SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: environment.OTEL_EXPORTER_OTLP_HEADERS,
    INNGEST_DEV: environment.INNGEST_DEV,
    INNGEST_BASE_URL: environment.INNGEST_BASE_URL,
  });
  const scopedSending = parseScopedSendingRuntime(environment);
  const triageReplyDrill = parseTriageReplyDrill(environment);
  const issues: ConfigIssue[] = [];

  const slackCoreMemberUserIds =
    parsed.SLACK_CORE_MEMBER_USER_IDS?.split(",").map((id) => id.trim()) ?? [];
  if (
    (parsed.SLACK_CLIENT_APPROVAL_ENABLED === "1" ||
      parsed.SLACK_CORE_MEMBER_USER_IDS !== undefined) &&
    (slackCoreMemberUserIds.length !== 3 ||
      new Set(slackCoreMemberUserIds).size !== 3 ||
      slackCoreMemberUserIds.some((id) => !/^[UW][A-Z0-9]{8,}$/u.test(id)))
  ) {
    issues.push(
      configIssue(
        "SLACK_CORE_MEMBER_USER_IDS",
        "must contain exactly three distinct Slack user IDs in Thar, Hayk, Shivam order",
      ),
    );
  }

  if (
    parsed.SLACK_BOOKING_ALERT_CHANNEL_ID !== undefined &&
    !/^[CG][A-Z0-9]{1,31}$/u.test(parsed.SLACK_BOOKING_ALERT_CHANNEL_ID)
  )
    issues.push(
      configIssue(
        "SLACK_BOOKING_ALERT_CHANNEL_ID",
        "must be a Slack channel ID",
      ),
    );
  if (
    parsed.SLACK_INTERESTED_REPLY_CHANNEL_ID !== undefined &&
    !/^[CG][A-Z0-9]{1,31}$/u.test(parsed.SLACK_INTERESTED_REPLY_CHANNEL_ID)
  ) {
    issues.push(
      configIssue(
        "SLACK_INTERESTED_REPLY_CHANNEL_ID",
        "must be a Slack channel ID",
      ),
    );
  }
  if (
    parsed.SLACK_SEARCH_REQUEST_CHANNEL_ID !== undefined &&
    !/^[CG][A-Z0-9]{1,31}$/u.test(parsed.SLACK_SEARCH_REQUEST_CHANNEL_ID)
  )
    issues.push(
      configIssue(
        "SLACK_SEARCH_REQUEST_CHANNEL_ID",
        "must be a Slack channel ID",
      ),
    );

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
          localAlternativePorts: ["3103"],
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
  if (parsed.EXA_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(parsed.APP_ENV, "EXA_API_KEY", parsed.EXA_API_KEY),
    );
  }
  if (parsed.HEYREACH_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "HEYREACH_API_KEY",
        parsed.HEYREACH_API_KEY,
      ),
    );
  }
  validateSlackClientApproval(
    parsed.APP_ENV,
    parsed.SLACK_CLIENT_APPROVAL_ENABLED,
    {
      SLACK_BOT_TOKEN: parsed.SLACK_BOT_TOKEN,
      SLACK_SIGNING_SECRET: parsed.SLACK_SIGNING_SECRET,
    },
    issues,
  );

  validateLocalInngest(
    parsed.APP_ENV,
    parsed.INNGEST_DEV,
    parsed.INNGEST_BASE_URL,
    issues,
  );
  validateCalcom(parsed, issues);
  validateCalendly(parsed, issues);
  validateGoogleCalendar(parsed, issues);
  const mcpConnect = parseMcpConnect(parsed, issues);
  throwForIssues(scope, issues);

  return Object.freeze({
    ...scopedSending,
    ...triageReplyDrill,
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    appOrigin: parsed.APP_ORIGIN,
    ...(parsed.WORKFLOWS_ORIGIN === undefined
      ? {}
      : { workflowsOrigin: parsed.WORKFLOWS_ORIGIN }),
    ...(mcpConnect === undefined ? {} : { mcpConnect }),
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
    ...calcomConfig(parsed),
    ...calendlyConfig(parsed),
    ...googleCalendarConfig(parsed),
    snd06InactiveCampaignEnabled:
      parsed.SND06_INACTIVE_CAMPAIGN_ENABLED === "1",
    sendingReleaseEnabled: parsed.SENDING_RELEASE_ENABLED === "1",
    instantlyProviderExecutionEnabled:
      parsed.INSTANTLY_PROVIDER_EXECUTION_ENABLED === "1",
    contactEnrichmentEnabled: parsed.CONTACT_ENRICHMENT_ENABLED === "1",
    triageClassifierEnabled: parsed.TRIAGE_CLASSIFIER_ENABLED === "1",
    triageReplySendEnabled: parsed.TRIAGE_REPLY_SEND_ENABLED === "1",
    autonomousSourcingRolePersonasEnabled:
      parsed.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED === "1",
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
    ...(parsed.EXA_API_KEY === undefined
      ? {}
      : { exaApiKey: parsed.EXA_API_KEY }),
    marketRefreshEnabled: parsed.MARKET_REFRESH_ENABLED === "1",
    talentIntelligenceEnabled: parsed.TALENT_INTELLIGENCE_ENABLED === "1",
    slackClientApprovalEnabled: parsed.SLACK_CLIENT_APPROVAL_ENABLED === "1",
    slackCoreMemberUserIds: Object.freeze(slackCoreMemberUserIds),
    ...(parsed.SLACK_INTERESTED_REPLY_CHANNEL_ID === undefined
      ? {}
      : {
          slackInterestedReplyChannelId:
            parsed.SLACK_INTERESTED_REPLY_CHANNEL_ID,
        }),
    ...(parsed.SLACK_BOOKING_ALERT_CHANNEL_ID === undefined
      ? {}
      : { slackBookingAlertChannelId: parsed.SLACK_BOOKING_ALERT_CHANNEL_ID }),
    ...(parsed.SLACK_SEARCH_REQUEST_CHANNEL_ID === undefined
      ? {}
      : {
          slackSearchRequestChannelId: parsed.SLACK_SEARCH_REQUEST_CHANNEL_ID,
        }),
    ...(parsed.SLACK_SIGNING_SECRET === undefined
      ? {}
      : { slackSigningSecret: parsed.SLACK_SIGNING_SECRET }),
    ...(parsed.HEYREACH_WORKSPACE_ID === undefined
      ? {}
      : { heyReachWorkspaceId: parsed.HEYREACH_WORKSPACE_ID }),
    heyReachConnectionEnabled: parsed.HEYREACH_CONNECTION_ENABLED === "1",
    heyReachPreparationEnabled: parsed.HEYREACH_PREPARATION_ENABLED === "1",
    heyReachInboxEnabled: parsed.HEYREACH_INBOX_ENABLED === "1",
    heyReachControlsEnabled: parsed.HEYREACH_CONTROLS_ENABLED === "1",
    heyReachDeliveryEnabled: parsed.HEYREACH_DELIVERY_ENABLED === "1",
    heyReachManualReplyEnabled: parsed.HEYREACH_MANUAL_REPLY_ENABLED === "1",
    ...(parsed.HEYREACH_API_KEY === undefined
      ? {}
      : { heyReachApiKey: parsed.HEYREACH_API_KEY }),
    ...(parsed.SLACK_BOT_TOKEN === undefined
      ? {}
      : { slackBotToken: parsed.SLACK_BOT_TOKEN }),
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
