// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import production from "../playwright.config";
import { createBrowserSuite } from "../playwright.shared";

describe("Production browser suite startup", () => {
  it("builds before Playwright so its server budget covers startup only", async () => {
    const webServer = production.webServer;
    expect(Array.isArray(webServer)).toBe(false);
    if (webServer === undefined || Array.isArray(webServer)) return;
    expect(webServer.command).toBe(
      "pnpm exec next start --hostname 127.0.0.1 --port 3100",
    );

    const manifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as { readonly scripts: Readonly<Record<string, string>> };
    expect(manifest.scripts["test:e2e:production"]).toBe(
      "pnpm --workspace-root run build:test && playwright test",
    );
  });
});

describe("Playwright server isolation", () => {
  it("always starts a test-owned provider-free server", () => {
    const config = createBrowserSuite({
      baseURL: "http://127.0.0.1:3100",
      command: "synthetic-command",
      readinessPath: "/api/health",
      reportName: "synthetic",
    });
    const webServer = config.webServer;
    expect(Array.isArray(webServer)).toBe(false);
    if (webServer === undefined || Array.isArray(webServer)) return;

    expect(webServer.reuseExistingServer).toBe(false);
    expect(webServer.env).toMatchObject({
      A4_STRATEGY_AGENT_AI_ENABLED: "",
      A4_STRATEGY_GENERATION_AI_ENABLED: "",
      A5_CANDIDATE_SCORING_AI_ENABLED: "",
      A5_STRATEGY_EXPANSION_AI_ENABLED: "",
      A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "",
      A5_EMPLOYER_FACTS_ENABLED: "",
      A5_COMPANY_EVENTS_FEED_ENABLED: "",
      A5_SIGNAL_PROBE_ENABLED: "",
      A5_RANKED_ROUTE_ENABLED: "",
      A5_COMPANY_COHORT_ROUTE_ENABLED: "",
      APP_ORIGIN: "http://127.0.0.1:3100",
      INSTANTLY_API_KEY: "",
      OPENAI_API_KEY: "",
    });
  });
});
