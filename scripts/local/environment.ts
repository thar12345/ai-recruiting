import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "../../packages/config/src/internal/runtime-env.js";

export const localWebDatabaseUrl =
  "postgresql://provena_web_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable";
export const localWorkerDatabaseUrl =
  "postgresql://provena_worker_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable";

export interface LocalSupabasePublicEnvironment {
  readonly publishableKey: string;
  readonly url: string;
}

export interface LocalEnvironmentBundle {
  readonly root: Readonly<Record<string, string>>;
  readonly web: Readonly<Record<string, string>>;
  readonly workflows: Readonly<Record<string, string>>;
}

const sharedEnvironment = {
  APP_ENV: "local",
  APP_VERSION: "local-development",
  APP_ORIGIN: "http://127.0.0.1:3000",
  LOG_LEVEL: "debug",
  INNGEST_DEV: "1",
  INNGEST_BASE_URL: "http://127.0.0.1:8288",
  INNGEST_EVENT_KEY: "fake-local-only",
  HEALTHCHECK_TOKEN: "fake-local-only",
  INTERNAL_SERVICE_TOKEN: "fake-local-only-internal-token",
  SENTRY_DSN: "",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "",
  OTEL_EXPORTER_OTLP_HEADERS: "",
} as const;

/** A fixed local-only key: local cal.com connections use the fake adapter and
 * hold no real credential. */
export const localCalcomTokenEncryptionKey =
  "cHJvdmVuYS1sb2NhbC1vbmx5LWNhbGNvbS1rZXktMDE=";

export function createLocalEnvironmentBundle(
  supabase: LocalSupabasePublicEnvironment,
): LocalEnvironmentBundle {
  const web = {
    ...sharedEnvironment,
    OTEL_SERVICE_NAME: "provena-web",
    WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
    MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
    WORKFLOWS_INTERNAL_BASE_URL: "http://127.0.0.1:3001",
    NEXT_PUBLIC_APP_ENV: "local",
    NEXT_PUBLIC_SUPABASE_URL: supabase.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabase.publishableKey,
    NEXT_PUBLIC_SENTRY_DSN: "",
    DATABASE_URL: localWebDatabaseUrl,
    EXA_SEARCH_AVAILABLE: "",
    TRIAGE_INBOX_ENABLED: "",
    TRIAGE_CLASSIFIER_ENABLED: "",
    TRIAGE_REPLY_SEND_ENABLED: "",
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "",
    SLACK_CLIENT_APPROVAL_ENABLED: "",
    SLACK_SIGNING_SECRET: "",
    HEYREACH_WORKSPACE_ID: "",
    HEYREACH_API_KEY: "",
    HEYREACH_CONNECTION_ENABLED: "",
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    SLACK_BOT_TOKEN: "",
    OPENAI_API_KEY: "",
    CALCOM_TOKEN_ENCRYPTION_KEY: localCalcomTokenEncryptionKey,
    CALCOM_OAUTH_CLIENT_ID: "",
    CALCOM_OAUTH_CLIENT_SECRET: "",
    CALENDLY_TOKEN_ENCRYPTION_KEY: "",
    CALENDLY_OAUTH_CLIENT_ID: "",
    CALENDLY_OAUTH_CLIENT_SECRET: "",
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "",
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "",
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "",
  } as const;
  const workflows = {
    ...sharedEnvironment,
    OTEL_SERVICE_NAME: "provena-workflows",
    MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
    MCP_CONNECT_ENABLED: "",
    MCP_OAUTH_REDIRECT_ALLOWLIST:
      "https://claude.ai/api/mcp/auth_callback,http://localhost/callback,http://127.0.0.1/callback",
    WORKER_DATABASE_URL: localWorkerDatabaseUrl,
    INNGEST_SIGNING_KEY: "fake-local-only",
    INNGEST_SIGNING_KEY_FALLBACK: "",
    OPENAI_API_KEY: "",
    SND06_INACTIVE_CAMPAIGN_ENABLED: "",
    INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
    TRIAGE_CLASSIFIER_ENABLED: "",
    TRIAGE_REPLY_SEND_ENABLED: "",
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "",
    INSTANTLY_API_KEY: "",
    INSTANTLY_WEBHOOK_SECRET: "",
    EXA_API_KEY: "",
    MARKET_REFRESH_ENABLED: "",
    TALENT_INTELLIGENCE_ENABLED: "",
    SLACK_CLIENT_APPROVAL_ENABLED: "",
    HEYREACH_WORKSPACE_ID: "",
    HEYREACH_API_KEY: "",
    HEYREACH_CONNECTION_ENABLED: "",
    HEYREACH_PREPARATION_ENABLED: "",
    HEYREACH_INBOX_ENABLED: "",
    HEYREACH_CONTROLS_ENABLED: "",
    HEYREACH_DELIVERY_ENABLED: "",
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    SLACK_BOT_TOKEN: "",
    SLACK_SIGNING_SECRET: "",
    SLACK_INTERESTED_REPLY_CHANNEL_ID: "",
    SLACK_BOOKING_ALERT_CHANNEL_ID: "",
    SLACK_SEARCH_REQUEST_CHANNEL_ID: "",
    CALCOM_TOKEN_ENCRYPTION_KEY: localCalcomTokenEncryptionKey,
    CALCOM_OAUTH_CLIENT_ID: "",
    CALCOM_OAUTH_CLIENT_SECRET: "",
    CALENDLY_TOKEN_ENCRYPTION_KEY: "",
    CALENDLY_OAUTH_CLIENT_ID: "",
    CALENDLY_OAUTH_CLIENT_SECRET: "",
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "",
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "",
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "",
  } as const;

  parseWebServerEnv(web);
  parseWorkflowsEnv(workflows);

  return {
    root: {
      ...web,
      WORKER_DATABASE_URL: localWorkerDatabaseUrl,
      INNGEST_SIGNING_KEY: "fake-local-only",
      INNGEST_SIGNING_KEY_FALLBACK: "",
      OPENAI_API_KEY: "",
      SND06_INACTIVE_CAMPAIGN_ENABLED: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      INSTANTLY_API_KEY: "",
      INSTANTLY_WEBHOOK_SECRET: "",
    },
    web,
    workflows,
  };
}

function renderEnvironment(
  environment: Readonly<Record<string, string>>,
): string {
  const lines = [
    "# Generated by pnpm local:setup. This file is ignored by Git.",
  ];
  for (const [name, value] of Object.entries(environment)) {
    if (value.includes("\n") || value.includes("\r")) {
      throw new Error("Local environment values must be single-line strings.");
    }
    lines.push(`${name}=${value}`);
  }
  return `${lines.join("\n")}\n`;
}

function writeIfAbsent(
  filePath: string,
  contents: string,
): "created" | "preserved" {
  if (existsSync(filePath)) return "preserved";
  try {
    writeFileSync(filePath, contents, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return "created";
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "EEXIST"
    ) {
      return "preserved";
    }
    throw error;
  }
}

export function writeLocalEnvironmentFiles(
  repositoryRoot: string,
  bundle: LocalEnvironmentBundle,
): Readonly<Record<"root" | "web" | "workflows", "created" | "preserved">> {
  return {
    root: writeIfAbsent(
      path.join(repositoryRoot, ".env.local"),
      renderEnvironment(bundle.root),
    ),
    web: writeIfAbsent(
      path.join(repositoryRoot, "apps", "web", ".env.local"),
      renderEnvironment(bundle.web),
    ),
    workflows: writeIfAbsent(
      path.join(repositoryRoot, "apps", "workflows", ".env.local"),
      renderEnvironment(bundle.workflows),
    ),
  };
}
