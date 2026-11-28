// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";
import { describe, expect, it } from "vitest";

import production from "../../../playwright.config";
import development from "../../../playwright.dev.config";
import publishHarness from "../../../playwright.publish.config";
import sendingRelease from "../../../playwright.sending-release.config";
import linkedInTasks from "../../../playwright.linkedin-tasks.config";
import slack from "../../../playwright.slack.config";
import triage from "../../../playwright.triage.config";
import replyGateOff from "../../../playwright.triage-reply-gate-off.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * LinkedIn sender Tasks open on a HeyReach key and workspace, which every
 * other suite's server blanks. This suite holds only placeholders for those
 * two, keeps positive HeyReach mutation and every Slack and Triage gate
 * closed, and is the only suite that runs its spec.
 */
describe("LinkedIn sender Tasks browser suite", () => {
  it("opens only the read-only HeyReach condition with placeholders on a provider-free server", () => {
    const webServer = linkedInTasks.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error(
        "The LinkedIn Tasks browser suite must own one web server.",
      );
    }
    expect(linkedInTasks.testMatch).toBe("**/linkedin-sender-tasks.spec.ts");
    expect(webServer).toMatchObject({
      command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
      env: {
        ...PROVIDER_FREE_TEST_OVERRIDES,
        APP_ORIGIN: "http://127.0.0.1:3102",
        HEYREACH_API_KEY: "fake-local-only",
        HEYREACH_WORKSPACE_ID: "900000000000000001",
        HEYREACH_CONNECTION_ENABLED: "",
        HEYREACH_MANUAL_REPLY_ENABLED: "",
        SLACK_CLIENT_APPROVAL_ENABLED: "",
        TRIAGE_INBOX_ENABLED: "",
      },
      reuseExistingServer: false,
      url: "http://127.0.0.1:3102/api/health",
    });
    expect(webServer.env).toMatchObject({
      HEYREACH_PREPARATION_ENABLED: "",
      HEYREACH_INBOX_ENABLED: "",
      HEYREACH_CONTROLS_ENABLED: "",
      HEYREACH_MANUAL_REPLY_ENABLED: "",
      INSTANTLY_API_KEY: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      OPENAI_API_KEY: "",
      SENDING_RELEASE_ENABLED: "",
      SLACK_BOT_TOKEN: "",
      TRIAGE_CLASSIFIER_ENABLED: "",
      TRIAGE_REPLY_SEND_ENABLED: "",
    });
  });

  it.each([
    ["production", production],
    ["development", development],
    ["publish harness", publishHarness],
    ["sending release", sendingRelease],
    ["Slack", slack],
    ["Triage", triage],
    ["Triage reply gate-off", replyGateOff],
  ])("keeps LinkedIn Tasks closed on the %s suite's server", (_, suite) => {
    const webServer = suite.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("Every browser suite must own one web server.");
    }
    expect(webServer.env).toMatchObject({
      HEYREACH_API_KEY: "",
      HEYREACH_WORKSPACE_ID: "",
    });
  });

  it("is the only suite that runs its spec", () => {
    expect(production.testIgnore).toContain("**/linkedin-sender-tasks.spec.ts");
    for (const suite of [slack, sendingRelease, replyGateOff])
      expect(suite.testMatch).not.toContain("**/linkedin-sender-tasks.spec.ts");
    expect(triage.testMatch).toBe("**/triage-*.spec.ts");
  });

  it("runs inside test:e2e on the production build and in the CI gates group", async () => {
    const packageJson = JSON.parse(
      await readFile(`${web}package.json`, "utf8"),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts["test:e2e"]).toMatch(
      /^pnpm test:e2e:production && pnpm test:e2e:linkedin-tasks && /u,
    );
    expect(packageJson.scripts["test:e2e:linkedin-tasks"]).toBe(
      "playwright test --config=playwright.linkedin-tasks.config.ts",
    );
    expect(
      (packageJson.scripts["test:e2e:ci:gates"] ?? "").split(" && "),
    ).toContain("playwright test --config=playwright.linkedin-tasks.config.ts");
    expect(packageJson.scripts["test:e2e:ci"]).toBe(
      "pnpm --workspace-root run build:test && pnpm test:e2e:ci:production && pnpm test:e2e:ci:gates",
    );
  });
});
