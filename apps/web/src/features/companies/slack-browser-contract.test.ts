// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";
import { describe, expect, it } from "vitest";

import production from "../../../playwright.config";
import slack from "../../../playwright.slack.config";
import triage from "../../../playwright.triage.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * The Slack channel card's gate-on stories need a server of their own, and
 * the gate-off boundary is proved on the production suite's server, which
 * blanks the gate. Neither suite may run the other's spec.
 */
describe("Slack browser suite", () => {
  it("opens Slack and Triage read gates with local placeholder secrets on a provider-free server", () => {
    const webServer = slack.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The Slack browser suite must own one web server.");
    }
    expect(slack.testMatch).toEqual([
      "**/company-slack-channel.spec.ts",
      "**/slack-submission-delivery.spec.ts",
      "**/slack-phase1-journey.spec.ts",
      "**/slack-phase2-journey.spec.ts",
      "**/slack-phase3-journey.spec.ts",
      "**/slack-tasks.spec.ts",
      "**/booking-sync-tasks.spec.ts",
    ]);
    expect(webServer).toMatchObject({
      command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
      env: {
        ...PROVIDER_FREE_TEST_OVERRIDES,
        APP_ORIGIN: "http://127.0.0.1:3102",
        SLACK_BOT_TOKEN: "fake-local-only",
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_SIGNING_SECRET: "fake-local-only",
        TRIAGE_INBOX_ENABLED: "1",
        TRIAGE_REPLY_SEND_ENABLED: "1",
      },
      reuseExistingServer: false,
      url: "http://127.0.0.1:3102/api/health",
    });
    expect(webServer.env).toMatchObject({
      HEYREACH_MANUAL_REPLY_ENABLED: "",
      TRIAGE_CLASSIFIER_ENABLED: "",
      TRIAGE_INBOX_ENABLED: "1",
      TRIAGE_REPLY_SEND_ENABLED: "1",
    });
  });

  it("is the only suite that runs its spec, and the production suite keeps the gate blank", () => {
    expect(production.testIgnore).toContain("**/company-slack-channel.spec.ts");
    expect(production.testIgnore).toContain(
      "**/slack-submission-delivery.spec.ts",
    );
    expect(production.testIgnore).toContain("**/slack-phase1-journey.spec.ts");
    expect(production.testIgnore).toContain("**/slack-phase2-journey.spec.ts");
    expect(production.testIgnore).toContain("**/slack-phase3-journey.spec.ts");
    expect(production.testIgnore).toContain("**/slack-tasks.spec.ts");
    expect(production.testIgnore).toContain("**/booking-sync-tasks.spec.ts");
    expect(triage.testMatch).toBe("**/triage-*.spec.ts");
    const webServer = production.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The production browser suite must own one web server.");
    }
    expect(webServer.env).toMatchObject({
      SLACK_BOT_TOKEN: "",
      SLACK_CLIENT_APPROVAL_ENABLED: "",
    });
  });

  it("runs inside test:e2e on the build sending-release made", async () => {
    const packageJson = JSON.parse(
      await readFile(`${web}package.json`, "utf8"),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts["test:e2e"]).toMatch(
      /pnpm test:e2e:sending-release && pnpm test:e2e:slack && pnpm test:e2e:triage/u,
    );
    expect(packageJson.scripts["test:e2e:slack"]).toBe(
      "playwright test --config=playwright.slack.config.ts",
    );
  });
});
