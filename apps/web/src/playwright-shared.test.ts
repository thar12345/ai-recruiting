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
      APP_ORIGIN: "http://127.0.0.1:3100",
      HEYREACH_MANUAL_REPLY_ENABLED: "",
      INSTANTLY_API_KEY: "",
      OPENAI_API_KEY: "",
    });
  });

  it("opens the web's Exa search flag but never gives a worker the key to spend", () => {
    const config = createBrowserSuite({
      baseURL: "http://127.0.0.1:3100",
      command: "synthetic-command",
      readinessPath: "/api/health",
      reportName: "synthetic",
    });
    const webServer = config.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The suite must own one web server.");
    }

    expect(webServer.env).toMatchObject({
      EXA_API_KEY: "",
      EXA_SEARCH_AVAILABLE: "1",
    });
  });

  it("lets one suite close the flag again", () => {
    const config = createBrowserSuite({
      baseURL: "http://127.0.0.1:3100",
      command: "synthetic-command",
      environment: { EXA_SEARCH_AVAILABLE: "" },
      readinessPath: "/api/health",
      reportName: "synthetic",
    });
    const webServer = config.webServer;
    if (webServer === undefined || Array.isArray(webServer)) {
      throw new Error("The suite must own one web server.");
    }

    expect(webServer.env).toMatchObject({ EXA_SEARCH_AVAILABLE: "" });
  });
});
