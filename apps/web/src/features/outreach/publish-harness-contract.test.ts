// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import harness from "../../../vite.publish-harness.config";
import browser from "../../../playwright.publish.config";

const web = fileURLToPath(new URL("../../../", import.meta.url));
const json = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8"));

describe("synthetic Publish executor boundary", () => {
  it("serves only a loopback strict port with no env-file or public asset directory", () => {
    expect(harness).toMatchObject({
      publicDir: false,
      envDir: false,
      envPrefix: [],
      server: {
        host: "127.0.0.1",
        port: 3120,
        strictPort: true,
        cors: false,
        allowedHosts: ["127.0.0.1"],
        fs: { strict: true },
      },
    });
    expect(harness.server?.fs?.allow).not.toContain(web);
    expect(harness.server?.fs?.allow).not.toContain(
      fileURLToPath(new URL("../../../../../../", import.meta.url)),
    );
  });
  it("is required by the ordinary web e2e chain, with pinned direct tooling", async () => {
    expect(await json(`${web}package.json`)).toMatchObject({
      scripts: {
        "test:e2e":
          "pnpm test:e2e:production && pnpm test:e2e:linkedin-tasks && pnpm test:e2e:development && pnpm test:e2e:publish && pnpm test:e2e:sending-release && pnpm test:e2e:slack && pnpm test:e2e:triage && pnpm test:e2e:triage-reply-gate-off",
        "test:e2e:publish":
          "playwright test --config=playwright.publish.config.ts",
      },
      devDependencies: { vite: "8.2.4" },
    });
    const production = await readFile(`${web}playwright.config.ts`, "utf8");
    expect(production).toContain('"**/publish-candidates.spec.ts"');
    expect(browser.testMatch).toBe("**/publish-candidates.spec.ts");
    const preflight = await readFile(
      `${web}../../scripts/test/require-provider-free-ports.ts`,
      "utf8",
    );
    expect(preflight).toContain("[3_001, 3_102, 3_120, 8_288]");
    expect(browser.webServer).toMatchObject({
      reuseExistingServer: false,
      env: {
        INSTANTLY_API_KEY: "",
        OPENAI_API_KEY: "",
        TRIAGE_INBOX_ENABLED: "",
      },
    });
  });
  it("imports the real dialog but no public route/action or provider client", async () => {
    const source = await readFile(`${web}e2e/publish-harness/main.tsx`, "utf8");
    expect(source).toContain(
      'from "@/features/outreach/components/publish-dialog"',
    );
    expect(source).not.toMatch(
      /publish-selection-actions|@provena\/(database|integrations)|fetch\(/u,
    );
    const action = await readFile(
      `${web}src/features/outreach/publish-selection-actions.ts`,
      "utf8",
    );
    expect(action).not.toMatch(
      /publishCampaignMembers|revalidatePath|outbox|fetch\(/u,
    );
  });
});
