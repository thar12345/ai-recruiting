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
    SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
    SENDING_RELEASE_ENABLED: "1",
    SENDING_AUTHORITY_POLICY: "scoped_acceptance_v1",
    SENDING_SCOPED_GRANT_ID: "00000000-0000-4000-8000-000000000001",
    TRIAGE_REPLY_DRILL_SEND_ID: "00000000-0000-4000-8000-000000000002",
    TRIAGE_REPLY_DRILL_EXPIRES_AT: "2026-09-19T12:20:00.000Z",
    INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
    CONTACT_ENRICHMENT_ENABLED: "1",
    TRIAGE_CLASSIFIER_ENABLED: "1",
    TRIAGE_REPLY_SEND_ENABLED: "1",
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "1",
    INSTANTLY_API_KEY: "synthetic-instantly-secret",
    INSTANTLY_WEBHOOK_SECRET: "synthetic-instantly-webhook-secret",
    CRUSTDATA_API_KEY: "synthetic-crust-secret",
    EXA_API_KEY: "synthetic-exa-secret",
    MARKET_REFRESH_ENABLED: "1",
    TALENT_INTELLIGENCE_ENABLED: "1",
    MCP_CONNECT_ENABLED: "1",
    OPENAI_API_KEY: "synthetic-openai-secret",
    SLACK_CLIENT_APPROVAL_ENABLED: "1",
    SLACK_SIGNING_SECRET: "synthetic-slack-signing-secret",
    HEYREACH_WORKSPACE_ID: "123",
    HEYREACH_API_KEY: "synthetic-heyreach-secret",
    HEYREACH_CONNECTION_ENABLED: "1",
    HEYREACH_PREPARATION_ENABLED: "1",
    HEYREACH_INBOX_ENABLED: "1",
    HEYREACH_CONTROLS_ENABLED: "1",
    HEYREACH_DELIVERY_ENABLED: "1",
    HEYREACH_MANUAL_REPLY_ENABLED: "1",
    SLACK_BOT_TOKEN: "synthetic-slack-bot-secret",
    SLACK_CORE_MEMBER_USER_IDS: "U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1",
    SLACK_INTERESTED_REPLY_CHANNEL_ID: "C0INTERNAL1",
    CALCOM_OAUTH_CLIENT_ID: "synthetic-calcom-client",
    CALCOM_OAUTH_CLIENT_SECRET: "synthetic-calcom-secret",
    CALENDLY_OAUTH_CLIENT_ID: "synthetic-calendly-client",
    CALENDLY_OAUTH_CLIENT_SECRET: "synthetic-calendly-secret",
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "synthetic-google-calendar-key",
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "synthetic-google-calendar-client",
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "synthetic-google-calendar-secret",
    SLACK_BOOKING_ALERT_CHANNEL_ID: "C0BOOKINGS1",
    SLACK_SEARCH_REQUEST_CHANNEL_ID: "C0SEARCH1",
    REQUIRED_LOCAL_VALUE: "preserved",
  };
  const isolated = providerFreeTestEnvironment(inherited);

  assert.deepEqual(
    childValues(isolated),
    providerNames.map(() => ""),
  );
  assert.equal(providerNames.length, 41);
  assert.equal(isolated.REQUIRED_LOCAL_VALUE, "preserved");
  assert.equal(inherited.OPENAI_API_KEY, "synthetic-openai-secret");
  assert.equal(inherited.CRUSTDATA_API_KEY, "synthetic-crust-secret");
  assert.equal(inherited.EXA_API_KEY, "synthetic-exa-secret");
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-crust-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-exa-secret"),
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
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-slack-signing-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-slack-bot-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-heyreach-secret"),
    false,
  );
  assert.equal(JSON.stringify(isolated).includes("U0HAYKTEST1"), false);
  assert.equal(JSON.stringify(isolated).includes("C0INTERNAL1"), false);
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-calcom-secret"),
    false,
  );
  assert.equal(
    JSON.stringify(isolated).includes("synthetic-google-calendar-secret"),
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
      "OPENAI_API_KEY=synthetic-file-openai\nINSTANTLY_API_KEY=synthetic-file-instantly\nINSTANTLY_WEBHOOK_SECRET=synthetic-file-instantly-webhook\nCRUSTDATA_API_KEY=synthetic-file-crust\nEXA_API_KEY=synthetic-file-exa\nSND06_INACTIVE_CAMPAIGN_ENABLED=1\nSENDING_RELEASE_ENABLED=1\nSENDING_AUTHORITY_POLICY=scoped_acceptance_v1\nSENDING_SCOPED_GRANT_ID=00000000-0000-4000-8000-000000000001\nTRIAGE_REPLY_DRILL_SEND_ID=00000000-0000-4000-8000-000000000002\nTRIAGE_REPLY_DRILL_EXPIRES_AT=2026-09-19T12:20:00.000Z\nINSTANTLY_PROVIDER_EXECUTION_ENABLED=1\nCONTACT_ENRICHMENT_ENABLED=1\nMARKET_REFRESH_ENABLED=1\nTALENT_INTELLIGENCE_ENABLED=1\nSLACK_CLIENT_APPROVAL_ENABLED=1\nSLACK_SIGNING_SECRET=synthetic-file-slack-signing\nHEYREACH_WORKSPACE_ID=123\nHEYREACH_API_KEY=synthetic-file-heyreach\nHEYREACH_CONNECTION_ENABLED=1\nHEYREACH_PREPARATION_ENABLED=1\nHEYREACH_INBOX_ENABLED=1\nHEYREACH_CONTROLS_ENABLED=1\nHEYREACH_DELIVERY_ENABLED=1\nHEYREACH_MANUAL_REPLY_ENABLED=1\nSLACK_BOT_TOKEN=synthetic-file-slack-bot\nSLACK_CORE_MEMBER_USER_IDS=U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1\nSLACK_INTERESTED_REPLY_CHANNEL_ID=C0INTERNAL1\nCALCOM_OAUTH_CLIENT_ID=synthetic-file-calcom-client\nCALCOM_OAUTH_CLIENT_SECRET=synthetic-file-calcom-secret\nCALENDLY_OAUTH_CLIENT_ID=synthetic-file-calendly-client\nCALENDLY_OAUTH_CLIENT_SECRET=synthetic-file-calendly-secret\nGOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY=synthetic-file-google-calendar-key\nGOOGLE_CALENDAR_OAUTH_CLIENT_ID=synthetic-file-google-calendar-client\nGOOGLE_CALENDAR_OAUTH_CLIENT_SECRET=synthetic-file-google-calendar-secret\nSLACK_BOOKING_ALERT_CHANNEL_ID=C0BOOKINGS1\nSLACK_SEARCH_REQUEST_CHANNEL_ID=C0SEARCH1\nMCP_CONNECT_ENABLED=1\n",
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
      "scoped_acceptance_v1",
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "2026-09-19T12:20:00.000Z",
      "1",
      "1",
      null,
      null,
      null,
      "synthetic-file-instantly",
      "synthetic-file-instantly-webhook",
      "synthetic-file-crust",
      "synthetic-file-exa",
      "1",
      "1",
      "1",
      "1",
      "synthetic-file-slack-signing",
      "123",
      "synthetic-file-heyreach",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "synthetic-file-slack-bot",
      "U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1",
      "C0INTERNAL1",
      "C0BOOKINGS1",
      "C0SEARCH1",
      "synthetic-file-calcom-client",
      "synthetic-file-calcom-secret",
      "synthetic-file-calendly-client",
      "synthetic-file-calendly-secret",
      "synthetic-file-google-calendar-key",
      "synthetic-file-google-calendar-client",
      "synthetic-file-google-calendar-secret",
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
  assert.match(
    packageJson.scripts["test:integration"] ?? "",
    /^pnpm build:workflows:test && tsx scripts\/local\/verify-workflow-runtime\.ts$/u,
  );
  for (const command of [
    "test:e2e",
    "test:e2e:production",
    "test:e2e:development",
    "test:e2e:ci",
    "test:e2e:ci:production",
    "test:e2e:ci:gates",
  ]) {
    assert.match(
      packageJson.scripts[command] ?? "",
      /^tsx scripts\/test\/require-provider-free-ports\.ts && pnpm local:members:require-empty && /u,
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
  assert.match(
    suite,
    /environment: \{ SENDING_RELEASE_ENABLED: "1", TRIAGE_INBOX_ENABLED: "" \}/u,
  );
});
