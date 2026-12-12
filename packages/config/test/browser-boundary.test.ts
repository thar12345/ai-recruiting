import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const PUBLIC_CANARY = "sb_publishable_0123456789publicbundlecanary";
const SERVER_CANARY = "do-not-emit-server-database-canary";
const SERVER_IDENTIFIERS = [
  "MCP_PUBLIC_ORIGIN",
  "MCP_CONNECT_ENABLED",
  "MCP_OAUTH_REDIRECT_ALLOWLIST",
  "CONTACT_ENRICHMENT_ENABLED",
  "MARKET_REFRESH_ENABLED",
  "TALENT_INTELLIGENCE_ENABLED",
  "TRIAGE_CLASSIFIER_ENABLED",
  "TRIAGE_REPLY_SEND_ENABLED",
  "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
  "TRIAGE_INBOX_ENABLED",
  "EXA_SEARCH_AVAILABLE",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "SLACK_SIGNING_SECRET",
  "HEYREACH_WORKSPACE_ID",
  "HEYREACH_API_KEY",
  "HEYREACH_CONNECTION_ENABLED",
  "HEYREACH_PREPARATION_ENABLED",
  "HEYREACH_INBOX_ENABLED",
  "HEYREACH_CONTROLS_ENABLED",
  "HEYREACH_DELIVERY_ENABLED",
  "HEYREACH_MANUAL_REPLY_ENABLED",
  "SLACK_BOT_TOKEN",
  "CALENDLY_TOKEN_ENCRYPTION_KEY",
  "CALENDLY_OAUTH_CLIENT_ID",
  "CALENDLY_OAUTH_CLIENT_SECRET",
  "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
  "EXA_API_KEY",
  "AWS_BACKUP_ROLE_ARN",
  "BACKUP_DATABASE_URL",
  "DATABASE_URL",
  "DATASET_DATABASE_URL",
  "DIRECT_URL",
  "HEALTHCHECK_TOKEN",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "SENTRY_AUTH_TOKEN",
  "SUPABASE_ACCESS_TOKEN",
  "TRAINING_DATASET_PSEUDONYM_KEY",
  "VERCEL_TOKEN",
  "WORKER_DATABASE_URL",
] as const;

describe("browser configuration boundary", () => {
  it("bundles only the reviewed public environment graph", async () => {
    const result = await build({
      absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
      bundle: true,
      define: {
        "process.env.DATABASE_URL": JSON.stringify(SERVER_CANARY),
        "process.env.NEXT_PUBLIC_APP_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SENTRY_DSN": JSON.stringify(
          "https://public@example.invalid/1",
        ),
        "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":
          JSON.stringify(PUBLIC_CANARY),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(
          "https://production-project.supabase.co",
        ),
      },
      entryPoints: ["src/web-public.ts"],
      format: "esm",
      minify: true,
      platform: "browser",
      treeShaking: true,
      write: false,
    });

    const bundle = result.outputFiles.map((file) => file.text).join("\n");
    expect(bundle).toContain(PUBLIC_CANARY);
    expect(bundle).not.toContain(SERVER_CANARY);
    expect(bundle).not.toContain("process.env");
    for (const identifier of SERVER_IDENTIFIERS) {
      expect(bundle).not.toContain(identifier);
    }
  });
});
