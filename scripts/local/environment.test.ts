import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createLocalEnvironmentBundle,
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
  writeLocalEnvironmentFiles,
} from "./environment.js";

const publicEnvironment = {
  publishableKey: "sb_publishable_0123456789abcdefghijklmnop",
  url: "http://127.0.0.1:54321",
} as const;

test("builds validated web and worker environment projections", () => {
  const bundle = createLocalEnvironmentBundle(publicEnvironment);

  assert.equal(bundle.web.DATABASE_URL, localWebDatabaseUrl);
  assert.equal("WORKER_DATABASE_URL" in bundle.web, false);
  assert.equal(bundle.workflows.WORKER_DATABASE_URL, localWorkerDatabaseUrl);
  assert.equal(bundle.workflows.OPENAI_API_KEY, "");
  assert.equal(bundle.workflows.SND06_INACTIVE_CAMPAIGN_ENABLED, "");
  // Web calls a model only for the agent chat turn; local setup leaves it blank
  // and a manual check supplies a key through the process environment.
  assert.equal(bundle.web.OPENAI_API_KEY, "");
  assert.equal("SND06_INACTIVE_CAMPAIGN_ENABLED" in bundle.web, false);
  assert.equal(bundle.workflows.EXA_API_KEY, "");
  assert.equal(bundle.workflows.MARKET_REFRESH_ENABLED, "");
  assert.equal(bundle.workflows.TALENT_INTELLIGENCE_ENABLED, "");
  assert.equal("TALENT_INTELLIGENCE_ENABLED" in bundle.web, false);
  assert.equal("EXA_API_KEY" in bundle.web, false);
  assert.equal(bundle.workflows.TRIAGE_CLASSIFIER_ENABLED, "");
  // Both apps read the Role personas gate, so both bundles write it closed.
  assert.equal(bundle.workflows.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED, "");
  assert.equal(bundle.web.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED, "");
  // Both apps read the classifier gate; only the web reads the inbox gate.
  // Local setup writes both closed, and each browser suite pins its own.
  assert.equal(bundle.web.TRIAGE_CLASSIFIER_ENABLED, "");
  assert.equal(bundle.web.TRIAGE_INBOX_ENABLED, "");
  assert.equal("TRIAGE_INBOX_ENABLED" in bundle.workflows, false);
  // Only the web reads the Exa search availability flag; the workers hold the
  // key itself. Local setup writes it closed and the chat browser suite opens it.
  assert.equal(bundle.web.EXA_SEARCH_AVAILABLE, "");
  assert.equal("EXA_SEARCH_AVAILABLE" in bundle.workflows, false);
  assert.equal(bundle.root.EXA_SEARCH_AVAILABLE, "");
  assert.equal(bundle.root.TRIAGE_CLASSIFIER_ENABLED, "");
  assert.equal(bundle.root.TRIAGE_INBOX_ENABLED, "");
  // The web links to the connector and the workflows app serves it, so both
  // read its origin. Local setup points it at the workflows origin. Only the
  // workflows app reads the OAuth gate, which local setup writes closed, and the
  // redirect allow-list that Claude's callback and loopback clients need.
  assert.equal(bundle.web.MCP_PUBLIC_ORIGIN, "http://127.0.0.1:3001");
  assert.equal(bundle.root.MCP_PUBLIC_ORIGIN, "http://127.0.0.1:3001");
  assert.equal(bundle.workflows.MCP_PUBLIC_ORIGIN, "http://127.0.0.1:3001");
  assert.equal(bundle.workflows.MCP_CONNECT_ENABLED, "");
  assert.equal(
    bundle.workflows.MCP_OAUTH_REDIRECT_ALLOWLIST,
    "https://claude.ai/api/mcp/auth_callback,http://localhost/callback,http://127.0.0.1/callback",
  );
  assert.equal("MCP_CONNECT_ENABLED" in bundle.web, false);
  assert.equal("MCP_OAUTH_REDIRECT_ALLOWLIST" in bundle.web, false);
  assert.equal(bundle.web.SLACK_CLIENT_APPROVAL_ENABLED, "");
  assert.equal(bundle.web.SLACK_SIGNING_SECRET, "");
  assert.equal(bundle.web.HEYREACH_API_KEY, "");
  assert.equal(bundle.web.HEYREACH_CONNECTION_ENABLED, "");
  assert.equal(bundle.web.HEYREACH_WORKSPACE_ID, "");
  assert.equal(bundle.workflows.HEYREACH_API_KEY, "");
  assert.equal(bundle.workflows.HEYREACH_CONNECTION_ENABLED, "");
  assert.equal(bundle.workflows.HEYREACH_PREPARATION_ENABLED, "");
  assert.equal(bundle.workflows.HEYREACH_INBOX_ENABLED, "");
  assert.equal(bundle.workflows.HEYREACH_CONTROLS_ENABLED, "");
  assert.equal(bundle.workflows.HEYREACH_DELIVERY_ENABLED, "");
  assert.equal(bundle.workflows.HEYREACH_MANUAL_REPLY_ENABLED, "");
  assert.equal(bundle.web.HEYREACH_MANUAL_REPLY_ENABLED, "");
  assert.equal("HEYREACH_PREPARATION_ENABLED" in bundle.web, false);
  assert.equal("HEYREACH_INBOX_ENABLED" in bundle.web, false);
  assert.equal("HEYREACH_CONTROLS_ENABLED" in bundle.web, false);
  assert.equal("HEYREACH_DELIVERY_ENABLED" in bundle.web, false);
  assert.equal(bundle.workflows.HEYREACH_WORKSPACE_ID, "");
  assert.equal(bundle.web.SLACK_BOT_TOKEN, "");
  assert.equal(bundle.workflows.SLACK_CLIENT_APPROVAL_ENABLED, "");
  assert.equal(bundle.workflows.SLACK_BOT_TOKEN, "");
  assert.equal(bundle.workflows.SLACK_SIGNING_SECRET, "");
  assert.equal(bundle.workflows.SLACK_INTERESTED_REPLY_CHANNEL_ID, "");
  // Calendly connects by OAuth alone and has no fake adapter, so local setup
  // writes its key and OAuth pair blank and Calendly is not offered.
  for (const name of [
    "CALENDLY_TOKEN_ENCRYPTION_KEY",
    "CALENDLY_OAUTH_CLIENT_ID",
    "CALENDLY_OAUTH_CLIENT_SECRET",
  ] as const) {
    assert.equal(bundle.web[name], "");
    assert.equal(bundle.workflows[name], "");
    assert.equal(bundle.root[name], "");
  }
  assert.equal(bundle.root.SLACK_SIGNING_SECRET, "");
  assert.equal("DATABASE_URL" in bundle.workflows, false);
  assert.equal(bundle.root.DATABASE_URL, localWebDatabaseUrl);
  assert.equal(bundle.root.WORKER_DATABASE_URL, localWorkerDatabaseUrl);
  assert.equal(bundle.root.SND06_INACTIVE_CAMPAIGN_ENABLED, "");
});

test("writes ignored environment files once with private permissions", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-local-env-"));
  try {
    mkdirSync(path.join(root, "apps", "web"), { recursive: true });
    mkdirSync(path.join(root, "apps", "workflows"), { recursive: true });
    const first = writeLocalEnvironmentFiles(
      root,
      createLocalEnvironmentBundle(publicEnvironment),
    );
    assert.deepEqual(first, {
      root: "created",
      web: "created",
      workflows: "created",
    });

    const rootPath = path.join(root, ".env.local");
    const webPath = path.join(root, "apps", "web", ".env.local");
    const workflowsPath = path.join(root, "apps", "workflows", ".env.local");
    if (platform() !== "win32") {
      assert.equal(statSync(rootPath).mode & 0o777, 0o600);
      assert.equal(statSync(webPath).mode & 0o777, 0o600);
      assert.equal(statSync(workflowsPath).mode & 0o777, 0o600);
    }
    assert.match(readFileSync(rootPath, "utf8"), /WORKER_DATABASE_URL=/u);
    assert.doesNotMatch(readFileSync(webPath, "utf8"), /WORKER_DATABASE_URL=/u);
    assert.match(readFileSync(workflowsPath, "utf8"), /WORKER_DATABASE_URL=/u);
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /SND06_INACTIVE_CAMPAIGN_ENABLED=/u,
    );
    assert.doesNotMatch(
      readFileSync(workflowsPath, "utf8"),
      /(?:^|\n)DATABASE_URL=/u,
    );

    const originalWeb = readFileSync(webPath, "utf8");
    const second = writeLocalEnvironmentFiles(
      root,
      createLocalEnvironmentBundle({
        ...publicEnvironment,
        publishableKey: "sb_publishable_replacement0123456789",
      }),
    );
    assert.deepEqual(second, {
      root: "preserved",
      web: "preserved",
      workflows: "preserved",
    });
    assert.equal(readFileSync(webPath, "utf8"), originalWeb);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
