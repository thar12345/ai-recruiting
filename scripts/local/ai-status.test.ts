import assert from "node:assert/strict";
import test from "node:test";

import type { ActiveLocalSupabaseRuntime } from "../database/local-supabase-session.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  categorizeLocalAiErrorCode,
  collectLocalAiStatus,
  localAiPromptExpectations,
  type LocalAiStatusDependencies,
} from "./ai-status.js";

test("classifies Strategy validation failures without matching strategy as rate", () => {
  assert.equal(
    categorizeLocalAiErrorCode("strategy_output_invalid"),
    "invalid_output",
  );
  assert.equal(
    categorizeLocalAiErrorCode("strategy_sources_invalid"),
    "invalid_output",
  );
  assert.equal(
    categorizeLocalAiErrorCode("provider_rate_limited"),
    "rate_limit",
  );
});

const runtime: ActiveLocalSupabaseRuntime = {
  desktop: false,
  docker: {
    createNetwork: () => true,
    inspectNetwork: () => ({ state: "absent" }),
    inspectProjectContainers: () => ({ state: "absent" }),
    // Reading prompts touches no lifecycle, so a call here is a defect rather
    // than a case to stub: throwing makes it fail loudly instead of quietly.
    removeNetwork: (): never => {
      throw new Error("this command must not remove the Docker network");
    },
    removeProjectContainers: () => true,
  },
  identity: localSupabaseIdentity,
  runSupabase: () => ({ signal: null, status: 0, stdout: "" }),
};
const readyPrompts = localAiPromptExpectations.map(
  ([capability, id, model]) => ({
    capability,
    hash: "match" as const,
    id,
    lifecycle: "active" as "active" | "inactive" | "retired",
    model,
  }),
);
test("tracks the final reviewed Strategy prompt identities", () => {
  assert.deepEqual(localAiPromptExpectations.slice(-2), [
    [
      "strategy_generation",
      "a4000000-0000-4000-8000-00000000000a",
      "gpt-5.6-terra",
    ],
    [
      "strategy_agent_response",
      "a4000000-0000-4000-8000-000000000007",
      "gpt-5.6-terra",
    ],
  ]);
});
function databaseSnapshot(
  currentRevision = "20260904090000",
  prompts = readyPrompts,
) {
  return {
    currentRevision,
    minimumRuntimeRevision: "20260827114317",
    prompts,
    jobs: [{ count: 2, label: "pending", oldestAgeSeconds: 30 }],
    outbox: [{ count: 1, label: "processing", oldestAgeSeconds: 4 }],
    errorCategories: [
      { count: 1, label: "configuration", oldestAgeSeconds: null },
    ],
  };
}
interface FixtureOptions {
  readonly root?: string | null;
  readonly workflows?: string | null;
  readonly sessionFailure?: boolean;
  readonly reachable?: boolean;
  readonly database?: ReturnType<typeof databaseSnapshot>;
  readonly topology?: "ready" | "unsafe";
}
function fixture(options: FixtureOptions = {}): {
  readonly calls: { database: number; probe: number; session: number };
  readonly dependencies: LocalAiStatusDependencies;
} {
  const calls = { database: 0, probe: 0, session: 0 };
  const files = new Map([
    ["/repo/.env.local", options.root ?? null],
    [
      "/repo/apps/workflows/.env.local",
      options.workflows ??
        "APP_ENV=local\nOPENAI_API_KEY=fake-test-only\nA4_STRATEGY_GENERATION_AI_ENABLED=1\nA4_STRATEGY_AGENT_AI_ENABLED=1\n",
    ],
  ]);
  return {
    calls,
    dependencies: {
      now: () => new Date("2026-09-04T12:00:00.000Z"),
      prepareSession: () => {
        calls.session += 1;
        return options.sessionFailure === true
          ? { failure: "busy" }
          : { session: { runtime, dispose: () => true } };
      },
      probe: async () => {
        calls.probe += 1;
        return options.reachable !== false;
      },
      readDatabase: async () => {
        calls.database += 1;
        return options.database ?? databaseSnapshot();
      },
      readText: async (filePath) => files.get(filePath) ?? null,
      verifyTopology: async () => ({ state: options.topology ?? "ready" }),
    },
  };
}
test("reports a content-free ready result without provider or mutation dependencies", async () => {
  const { calls, dependencies } = fixture();
  const status = await collectLocalAiStatus(dependencies, "/repo");
  assert.deepEqual(status.blockers, []);
  assert.deepEqual(calls, { database: 1, probe: 3, session: 1 });
  assert.equal(JSON.stringify(status).includes("fake-test-only"), false);
});
test("distinguishes absent, blank, root-only, and workflows credentials", async (context) => {
  const cases = [
    ["absent", null, "APP_ENV=local\n"],
    ["blank", null, "APP_ENV=local\nOPENAI_API_KEY=''\n"],
    [
      "root_only",
      "APP_ENV=local\nOPENAI_API_KEY=root-secret\n",
      "APP_ENV=local\n",
    ],
    [
      "configured_restart_unknown",
      null,
      "APP_ENV=local\nOPENAI_API_KEY=workflow-secret\n",
    ],
  ] as const;
  for (const [expected, root, workflows] of cases) {
    await context.test(expected, async () => {
      const { dependencies } = fixture({ root, workflows });
      const status = await collectLocalAiStatus(dependencies, "/repo");
      assert.equal(status.configuration.credential, expected);
      assert.equal(JSON.stringify(status).includes("secret"), false);
    });
  }
});

test("reports switches and prompt lifecycle as independent blockers", async () => {
  const prompts = databaseSnapshot().prompts.map((prompt) =>
    prompt.capability === "strategy_generation"
      ? { ...prompt, lifecycle: "inactive" as const }
      : prompt,
  );
  const { dependencies } = fixture({
    database: databaseSnapshot(undefined, prompts),
    workflows:
      "APP_ENV=local\nOPENAI_API_KEY=fake\nA4_STRATEGY_AGENT_AI_ENABLED=1\n",
  });
  const status = await collectLocalAiStatus(dependencies, "/repo");
  assert.equal(status.configuration.strategyGeneration, "disabled");
  assert(status.blockers.includes("strategy_generation_switch_disabled"));
  assert(status.blockers.includes("strategy_generation_prompt_not_ready"));
});

test("keeps unreachable services separate from schema incompatibility", async () => {
  const { dependencies } = fixture({
    reachable: false,
    database: databaseSnapshot("20260801000000"),
  });
  const status = await collectLocalAiStatus(dependencies, "/repo");
  assert.equal(status.services.web, "unreachable");
  assert.equal(status.database.compatibility, "incompatible");
});

test("unknown ownership prevents every network and database inspection", async () => {
  for (const options of [
    { sessionFailure: true },
    { topology: "unsafe" as const },
  ]) {
    const { calls, dependencies } = fixture(options);
    const status = await collectLocalAiStatus(dependencies, "/repo");
    assert.equal(status.ownership, "unknown");
    assert.equal(calls.database, 0);
    assert.equal(calls.probe, 0);
  }
});

test("hosted and unsupported targets fail before acquiring the local lock", async () => {
  for (const target of ["production", "staging", "test"]) {
    const { calls, dependencies } = fixture({
      workflows: `APP_ENV=${target}\nOPENAI_API_KEY=fake\n`,
    });
    const status = await collectLocalAiStatus(dependencies, "/repo");
    assert.equal(status.target, "unsupported");
    assert.deepEqual(calls, { database: 0, probe: 0, session: 0 });
  }
});
