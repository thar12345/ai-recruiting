import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PROVIDER_FREE_TEST_OVERRIDES,
  providerFreeTestEnvironment,
} from "@provena/config/provider-free-test";

const providerNames = Object.keys(PROVIDER_FREE_TEST_OVERRIDES);
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

function childValues(environment: NodeJS.ProcessEnv): readonly string[] {
  const nestedSource = `process.stdout.write(JSON.stringify(${JSON.stringify(
    providerNames,
  )}.map((name) => process.env[name])))`;
  const source = `
    const { spawnSync } = require("node:child_process");
    const result = spawnSync(process.execPath, ["-e", ${JSON.stringify(
      nestedSource,
    )}], { encoding: "utf8", env: process.env });
    process.stdout.write(result.stdout);
  `;
  const result = spawnSync(process.execPath, ["-e", source], {
    encoding: "utf8",
    env: environment,
  });
  assert.equal(result.status, 0);
  return JSON.parse(result.stdout) as readonly string[];
}

test("hostile provider values are blank through child and grandchild processes", () => {
  const inherited = {
    A4_STRATEGY_AGENT_AI_ENABLED: "1",
    A4_STRATEGY_GENERATION_AI_ENABLED: "1",
    A4_STRATEGY_POOL_PROBE_ENABLED: "1",
    SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
    SENDING_RELEASE_ENABLED: "1",
    INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
    CONTACT_ENRICHMENT_ENABLED: "1",
    A5_CANDIDATE_SCORING_AI_ENABLED: "1",
    A5_SOURCING_SEARCH_ENABLED: "1",
    A5_STRATEGY_EXPANSION_AI_ENABLED: "1",
    A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "1",
    A5_PERSON_ENRICH_ENABLED: "1",
    A5_GITHUB_ENRICH_ENABLED: "1",
    INSTANTLY_API_KEY: "synthetic-instantly-secret",
    INSTANTLY_WEBHOOK_SECRET: "synthetic-instantly-webhook-secret",
    CRUSTDATA_API_KEY: "synthetic-crust-secret",
    OPENAI_API_KEY: "synthetic-openai-secret",
    REQUIRED_LOCAL_VALUE: "preserved",
  };
  const isolated = providerFreeTestEnvironment(inherited);

  assert.deepEqual(
    childValues(isolated),
    providerNames.map(() => ""),
  );
  assert.equal(providerNames.length, 23);
  assert.equal(isolated.REQUIRED_LOCAL_VALUE, "preserved");
  assert.equal(inherited.OPENAI_API_KEY, "synthetic-openai-secret");
  assert.equal(inherited.CRUSTDATA_API_KEY, "synthetic-crust-secret");
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-crust-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-openai-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-instantly-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-instantly-webhook-secret"),
    false,
  );
});

test("blank child overrides take precedence over Next local environment files", async () => {
  const directory = await mkdtemp(
    path.join(await realpath(tmpdir()), "provena-provider-free-"),
  );
  try {
    await writeFile(
      path.join(directory, ".env.local"),
      "OPENAI_API_KEY=synthetic-file-openai\nINSTANTLY_API_KEY=synthetic-file-instantly\nINSTANTLY_WEBHOOK_SECRET=synthetic-file-instantly-webhook\nCRUSTDATA_API_KEY=synthetic-file-crust\nA4_STRATEGY_GENERATION_AI_ENABLED=1\nA4_STRATEGY_AGENT_AI_ENABLED=1\nA4_STRATEGY_POOL_PROBE_ENABLED=1\nSND06_INACTIVE_CAMPAIGN_ENABLED=1\nSENDING_RELEASE_ENABLED=1\nINSTANTLY_PROVIDER_EXECUTION_ENABLED=1\nCONTACT_ENRICHMENT_ENABLED=1\nA5_CANDIDATE_SCORING_AI_ENABLED=1\nA5_SOURCING_SEARCH_ENABLED=1\nA5_STRATEGY_EXPANSION_AI_ENABLED=1\nA5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=1\n",
    );
    const source = `
      const { loadEnvConfig } = require("@next/env");
      loadEnvConfig(process.argv[1], false, { info() {}, error() {} });
      process.stdout.write(JSON.stringify(${JSON.stringify(
        providerNames,
      )}.map((name) => process.env[name])));
    `;
    const run = (environment: NodeJS.ProcessEnv) =>
      spawnSync(process.execPath, ["-e", source, directory], {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: environment,
      });

    const exposed = run({ NODE_ENV: "production" });
    assert.equal(exposed.status, 0);
    assert.deepEqual(JSON.parse(exposed.stdout), [
      "synthetic-file-openai",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "synthetic-file-instantly",
      "synthetic-file-instantly-webhook",
      "synthetic-file-crust",
    ]);

    const isolated = run(
      providerFreeTestEnvironment({ NODE_ENV: "production" }),
    );
    assert.equal(isolated.status, 0);
    assert.deepEqual(
      JSON.parse(isolated.stdout),
      providerNames.map(() => ""),
    );
    assert.equal(
      (await readFile(path.join(directory, ".env.local"), "utf8")).includes(
        "synthetic-file-openai",
      ),
      true,
    );
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("routine root commands use isolation without changing release builds", async () => {
  const packageJson = JSON.parse(
    await readFile(path.join(repositoryRoot, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  assert.match(packageJson.scripts.check ?? "", /build:test/u);
  assert.match(
    packageJson.scripts["test:integration"] ?? "",
    /build:workflows:test/u,
  );
  // The sourcing browser journey starts a prebuilt web app, so the web build
  // must finish before the smoke rather than inside Playwright's startup budget.
  assert.match(
    packageJson.scripts["test:integration"] ?? "",
    /pnpm build:test && tsx scripts\/local\/verify-workflow-runtime\.ts$/u,
  );
  for (const command of [
    "test:e2e",
    "test:e2e:production",
    "test:e2e:development",
  ]) {
    assert.match(
      packageJson.scripts[command] ?? "",
      /require-provider-free-ports/u,
    );
  }
  assert.doesNotMatch(packageJson.scripts.build ?? "", /provider-free/u);
  assert.doesNotMatch(
    packageJson.scripts["build:workflows"] ?? "",
    /provider-free/u,
  );
});

test("sending admission builds before the bounded server-start wait", async () => {
  const webPackage = JSON.parse(
    await readFile(path.join(repositoryRoot, "apps/web/package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  assert.match(
    webPackage.scripts["test:e2e:sending-release"] ?? "",
    /^pnpm --workspace-root run build:test && playwright test --config=playwright\.sending-release\.config\.ts$/u,
  );
  const suite = await readFile(
    path.join(repositoryRoot, "apps/web/playwright.sending-release.config.ts"),
    "utf8",
  );
  assert.match(suite, /command: "pnpm exec next start /u);
  assert.doesNotMatch(suite, /pnpm build/u);
  assert.match(suite, /environment: \{ SENDING_RELEASE_ENABLED: "1" \}/u);
});
