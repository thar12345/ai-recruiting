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
  assert.equal(bundle.workflows.A4_STRATEGY_GENERATION_AI_ENABLED, "");
  assert.equal(bundle.workflows.A4_STRATEGY_AGENT_AI_ENABLED, "");
  assert.equal(bundle.workflows.SND06_INACTIVE_CAMPAIGN_ENABLED, "");
  assert.equal(bundle.workflows.A5_STRATEGY_EXPANSION_AI_ENABLED, "");
  assert.equal(bundle.workflows.A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED, "");
  assert.equal("OPENAI_API_KEY" in bundle.web, false);
  assert.equal("A4_STRATEGY_GENERATION_AI_ENABLED" in bundle.web, false);
  assert.equal("A4_STRATEGY_AGENT_AI_ENABLED" in bundle.web, false);
  assert.equal("SND06_INACTIVE_CAMPAIGN_ENABLED" in bundle.web, false);
  assert.equal(bundle.workflows.A5_CANDIDATE_SCORING_AI_ENABLED, "");
  assert.equal("A5_CANDIDATE_SCORING_AI_ENABLED" in bundle.web, false);
  assert.equal("A5_STRATEGY_EXPANSION_AI_ENABLED" in bundle.web, false);
  assert.equal("A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED" in bundle.web, false);
  assert.equal("DATABASE_URL" in bundle.workflows, false);
  assert.equal(bundle.root.DATABASE_URL, localWebDatabaseUrl);
  assert.equal(bundle.root.WORKER_DATABASE_URL, localWorkerDatabaseUrl);
  assert.equal(bundle.root.A4_STRATEGY_GENERATION_AI_ENABLED, "");
  assert.equal(bundle.root.A4_STRATEGY_AGENT_AI_ENABLED, "");
  assert.equal(bundle.root.SND06_INACTIVE_CAMPAIGN_ENABLED, "");
  assert.equal(bundle.root.A5_CANDIDATE_SCORING_AI_ENABLED, "");
  assert.equal(bundle.root.A5_STRATEGY_EXPANSION_AI_ENABLED, "");
  assert.equal(bundle.root.A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED, "");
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
      /A4_STRATEGY_GENERATION_AI_ENABLED=/u,
    );
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /A4_STRATEGY_AGENT_AI_ENABLED=/u,
    );
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /SND06_INACTIVE_CAMPAIGN_ENABLED=/u,
    );
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /A5_CANDIDATE_SCORING_AI_ENABLED=/u,
    );
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /A5_STRATEGY_EXPANSION_AI_ENABLED=/u,
    );
    assert.match(
      readFileSync(workflowsPath, "utf8"),
      /A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=/u,
    );
    assert.doesNotMatch(
      readFileSync(webPath, "utf8"),
      /(?:A4_STRATEGY_(?:GENERATION|AGENT)|A5_(?:CANDIDATE_SCORING|STRATEGY_(?:EXPANSION|FEEDBACK_REVIEW)))_AI_ENABLED=/u,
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
