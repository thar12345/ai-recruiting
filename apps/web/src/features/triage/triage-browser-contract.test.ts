// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";
import { describe, expect, it } from "vitest";

import production from "../../../playwright.config";
import development from "../../../playwright.dev.config";
import publishHarness from "../../../playwright.publish.config";
import sendingRelease from "../../../playwright.sending-release.config";
import browser from "../../../playwright.triage.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));

describe("Triage browser suite", () => {
  it("opens only the three Triage gates on a provider-free server", () => {
    const webServer = browser.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The Triage browser suite must own one web server.");
    }
    expect(browser.testMatch).toBe("**/triage-*.spec.ts");
    expect(webServer).toMatchObject({
      command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
      env: {
        ...PROVIDER_FREE_TEST_OVERRIDES,
        APP_ORIGIN: "http://127.0.0.1:3102",
        TRIAGE_CLASSIFIER_ENABLED: "1",
        TRIAGE_INBOX_ENABLED: "1",
        TRIAGE_REPLY_SEND_ENABLED: "1",
      },
      reuseExistingServer: false,
      url: "http://127.0.0.1:3102/api/health",
    });
    expect(webServer.env).toMatchObject({
      INSTANTLY_API_KEY: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      OPENAI_API_KEY: "",
      SENDING_RELEASE_ENABLED: "",
    });
  });

  it.each([
    ["production", production],
    ["development", development],
    ["publish harness", publishHarness],
    ["sending release", sendingRelease],
  ])("keeps every Triage gate off on the %s suite's server", (_, suite) => {
    const webServer = suite.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("Every browser suite must own one web server.");
    }
    expect(webServer.env).toMatchObject({
      TRIAGE_CLASSIFIER_ENABLED: "",
      TRIAGE_INBOX_ENABLED: "",
      TRIAGE_REPLY_SEND_ENABLED: "",
    });
  });

  it("runs inside test:e2e after the last build, never in the gate-off suite", async () => {
    const packageJson = JSON.parse(
      await readFile(`${web}package.json`, "utf8"),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts["test:e2e"]).toMatch(
      /pnpm test:e2e:sending-release && pnpm test:e2e:triage$/u,
    );
    expect(packageJson.scripts["test:e2e:triage"]).toBe(
      "playwright test --config=playwright.triage.config.ts",
    );
    const production = await readFile(`${web}playwright.config.ts`, "utf8");
    expect(production).toContain('"**/triage-*.spec.ts"');
  });
});
