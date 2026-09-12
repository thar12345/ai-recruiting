import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const PUBLIC_CANARY = "sb_publishable_0123456789publicbundlecanary";
const SERVER_CANARY = "do-not-emit-server-database-canary";
const SERVER_IDENTIFIERS = [
  "A4_STRATEGY_AGENT_AI_ENABLED",
  "A4_STRATEGY_GENERATION_AI_ENABLED",
  "A4_STRATEGY_POOL_PROBE_ENABLED",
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
  "CONTACT_ENRICHMENT_ENABLED",
  "AWS_BACKUP_ROLE_ARN",
  "BACKUP_DATABASE_URL",
  "DATABASE_URL",
  "DIRECT_URL",
  "HEALTHCHECK_TOKEN",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "SENTRY_AUTH_TOKEN",
  "SUPABASE_ACCESS_TOKEN",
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
