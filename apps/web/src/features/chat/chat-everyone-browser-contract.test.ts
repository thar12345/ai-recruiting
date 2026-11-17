// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";
import { describe, expect, it } from "vitest";

import production from "../../../playwright.config";
import browser from "../../../playwright.chat-everyone.config";
import development from "../../../playwright.dev.config";
import publishHarness from "../../../playwright.publish.config";
import sendingRelease from "../../../playwright.sending-release.config";
import triage from "../../../playwright.triage.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * The chat rollout switch is a database row, so it cannot be told apart per
 * server. The one suite that turns it on runs alone, turns it on in its setup
 * and off in its teardown, and no other suite runs its spec.
 */
describe("chat for everyone browser suite", () => {
  it("runs one provider-free server and only its own spec", () => {
    const webServer = browser.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The chat-for-everyone suite must own one web server.");
    }
    expect(browser.testMatch).toBe("**/chat-everyone.spec.ts");
    expect(webServer).toMatchObject({
      command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
      env: {
        ...PROVIDER_FREE_TEST_OVERRIDES,
        APP_ORIGIN: "http://127.0.0.1:3102",
        TRIAGE_INBOX_ENABLED: "",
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

  it("turns the switch on in its setup and off in its teardown", async () => {
    expect(browser.globalSetup).toBe("./e2e/chat-everyone-setup.ts");
    expect(browser.globalTeardown).toBe("./e2e/chat-everyone-teardown.ts");
    expect(
      await readFile(`${web}e2e/chat-everyone-setup.ts`, "utf8"),
    ).toContain("setChatRolloutEveryone(true)");
    expect(
      await readFile(`${web}e2e/chat-everyone-teardown.ts`, "utf8"),
    ).toContain("setChatRolloutEveryone(false)");
  });

  it.each([
    ["production", production],
    ["development", development],
    ["publish harness", publishHarness],
    ["sending release", sendingRelease],
    ["Triage", triage],
  ])("sets and resets no switch on the %s suite", (_, suite) => {
    expect(suite.globalSetup).toBeUndefined();
    expect(suite.globalTeardown).toBeUndefined();
  });

  it("is the only suite that runs its spec", () => {
    expect(production.testIgnore).toContain("**/chat-everyone.spec.ts");
    for (const suite of [development, publishHarness, sendingRelease, triage])
      expect(suite.testMatch).not.toBe("**/chat-everyone.spec.ts");
  });

  it("runs last in test:e2e and before development in the CI gates group", async () => {
    const packageJson = JSON.parse(
      await readFile(`${web}package.json`, "utf8"),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts["test:e2e"]).toMatch(
      /pnpm test:e2e:triage-reply-gate-off && pnpm test:e2e:chat-everyone$/u,
    );
    expect(packageJson.scripts["test:e2e:chat-everyone"]).toBe(
      "playwright test --config=playwright.chat-everyone.config.ts",
    );
    expect(packageJson.scripts["test:e2e:ci"]).toBe(
      "pnpm --workspace-root run build:test && pnpm test:e2e:ci:production && pnpm test:e2e:ci:gates",
    );
    expect(packageJson.scripts["test:e2e:ci:gates"]).toContain(
      "playwright test --config=playwright.chat-everyone.config.ts && playwright test --config=playwright.dev.config.ts",
    );
  });
});
