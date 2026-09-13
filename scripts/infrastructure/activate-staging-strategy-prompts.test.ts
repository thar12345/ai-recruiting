import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "pg";

import type { HostedDatabaseProvisioningConfig } from "../../packages/config/src/release.js";
import { MAX_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import { reviewedLocalStrategyPrompts } from "../local/ai-prompts.js";
import { activateReviewedStagingPrompts } from "./activate-staging-strategy-prompts.js";

const config: HostedDatabaseProvisioningConfig = {
  directUrl:
    "postgresql://postgres.abcdefghijklmnopqrst:synthetic-owner@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
  environment: "staging",
  organizationId: "bcdefghijklmnopqrstu",
  projectRef: "abcdefghijklmnopqrst",
  region: "us-east-1",
  slot: "blue",
  web: {
    connectionString: "unused",
    login: "provena_web_login_blue",
    password: "unused",
    runtime: "web",
  },
  worker: {
    connectionString: "unused",
    login: "provena_worker_login_blue",
    password: "unused",
    runtime: "worker",
  },
};

test("activates only reviewed bytes and rolls back mismatches without accepting production", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  const queries: string[] = [];
  let schema = MAX_SCHEMA_REVISION as string;
  let validHash = true;
  let template = "Use only the supplied Brain facts.";
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string, parameters?: readonly unknown[]) => {
        queries.push(sql);
        if (sql.includes("max(revision)"))
          return { rows: [{ revision: schema }] };
        if (sql.includes("select id::text,capability"))
          return {
            rows: reviewedLocalStrategyPrompts.map((prompt) => ({
              ...prompt,
              schemaJsonHash: prompt.schemaHash,
              template,
              templateHash: validHash ? prompt.templateHash : "unexpected",
              lifecycle: "inactive",
            })),
          };
        if (sql.includes("set activated_at")) {
          assert.deepEqual(
            parameters?.[0],
            reviewedLocalStrategyPrompts.map((prompt) => prompt.id),
          );
          return { rows: [], rowCount: 2 };
        }
        return { rows: [] };
      },
    },
  });
  try {
    await activateReviewedStagingPrompts(config);
    assert.equal(queries.at(-1), "commit");
    assert.ok(queries.includes("set local role provena_migrator"));
    queries.length = 0;
    validHash = false;
    await assert.rejects(() => activateReviewedStagingPrompts(config));
    assert.equal(queries.at(-1), "rollback");
    assert.ok(!queries.some((sql) => sql.includes("set activated_at")));
    validHash = true;
    // Reviewed bytes the worker's input loader refuses are never activated.
    template = "r".repeat(64_001);
    queries.length = 0;
    await assert.rejects(() => activateReviewedStagingPrompts(config));
    assert.equal(queries.at(-1), "rollback");
    assert.ok(!queries.some((sql) => sql.includes("set activated_at")));
    template = "Use only the supplied Brain facts.";
    schema = "20260904040000";
    await assert.rejects(() => activateReviewedStagingPrompts(config));
    queries.length = 0;
    await assert.rejects(() =>
      activateReviewedStagingPrompts({ ...config, environment: "production" }),
    );
    assert.deepEqual(queries, []);
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});
