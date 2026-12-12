// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";

import browser from "../../../playwright.sending-release.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));

describe("provider-free browser launch admission", () => {
  it("reopens only the exact web release flag", () => {
    const webServer = browser.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("Sending release browser suite must own one web server.");
    }
    expect(browser.testMatch).toEqual([
      "**/campaign-release-admission.spec.ts",
      "**/campaign-client-review.spec.ts",
      "**/campaign-resume-reflow.spec.ts",
    ]);
    expect(webServer).toMatchObject({
      command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
      env: {
        ...PROVIDER_FREE_TEST_OVERRIDES,
        APP_ORIGIN: "http://127.0.0.1:3102",
        SENDING_RELEASE_ENABLED: "1",
        TRIAGE_INBOX_ENABLED: "",
      },
      reuseExistingServer: false,
      timeout: 120_000,
      url: "http://127.0.0.1:3102/api/health",
    });
    expect(webServer.env).toMatchObject({
      CONTACT_ENRICHMENT_ENABLED: "",
      CRUSTDATA_API_KEY: "",
      HEYREACH_MANUAL_REPLY_ENABLED: "",
      INSTANTLY_API_KEY: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      OPENAI_API_KEY: "",
      SND06_INACTIVE_CAMPAIGN_ENABLED: "",
    });
  });

  it("is isolated from the ordinary default-closed browser suite", async () => {
    const productionConfig = await readFile(
      `${web}playwright.config.ts`,
      "utf8",
    );
    for (const file of [
      "campaign-release-admission.spec.ts",
      "campaign-client-review.spec.ts",
      "campaign-resume-reflow.spec.ts",
    ]) {
      expect(productionConfig).toContain(`"**/${file}"`);
      const source = await readFile(`${web}e2e/${file}`, "utf8");
      expect(source).not.toContain("campaignReleaseRuntimeAvailable");
      expect(source).not.toMatch(/\btest[.]skip\s*\(/u);
    }

    const packageJson = JSON.parse(
      await readFile(`${web}package.json`, "utf8"),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts["test:e2e:sending-release"]).toBe(
      "pnpm --workspace-root run build:test && playwright test --config=playwright.sending-release.config.ts",
    );

    const authenticatedFixture = await readFile(
      `${web}e2e/authenticated-test.ts`,
      "utf8",
    );
    expect(authenticatedFixture).toMatch(
      /const supportedApplicationOrigins = new Set\(\[\s+"http:\/\/127[.]0[.]0[.]1:3100",\s+"http:\/\/127[.]0[.]0[.]1:3101",\s+"http:\/\/127[.]0[.]0[.]1:3102",\s+\]\);/u,
    );
  });
});
