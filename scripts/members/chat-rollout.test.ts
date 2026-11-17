import assert from "node:assert/strict";
import test from "node:test";

import type { MemberBootstrapConfig } from "./bootstrap.js";
import {
  chatRolloutClientConfig,
  parseChatRolloutArguments,
  runChatRolloutCli,
  setChatRollout,
} from "./chat-rollout.js";

const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const config: MemberBootstrapConfig = {
  directUrl: localUrl,
  environment: "local",
};

test("accepts only an explicit environment and one action", () => {
  assert.deepEqual(
    parseChatRolloutArguments(["--environment", "staging", "--everyone"]),
    { action: "everyone", environment: "staging" },
  );
  assert.deepEqual(
    parseChatRolloutArguments(["--", "--pilot-only", "--environment", "local"]),
    { action: "pilot_only", environment: "local" },
  );
  assert.deepEqual(
    parseChatRolloutArguments(["--environment", "production", "--everyone"]),
    { action: "everyone", environment: "production" },
  );
  for (const invalid of [
    [],
    ["--environment", "local"],
    ["--everyone"],
    ["--environment", "local", "--everyone", "--pilot-only"],
    ["--environment", "local", "--everyone", "--everyone"],
    ["--environment", "local", "--environment", "staging", "--everyone"],
    ["--environment", "preview", "--everyone"],
    ["--environment", "local", "--everyone", "--force"],
    ["--environment"],
  ]) {
    assert.equal(parseChatRolloutArguments(invalid), undefined);
  }
});

test("uses the reviewed TLS projection only for hosted connections", () => {
  const hostedConfig = chatRolloutClientConfig(hostedUrl);
  assert.equal(hostedConfig.application_name, "provena_chat_rollout");
  assert.equal(typeof hostedConfig.ssl, "object");
  const localConfig = chatRolloutClientConfig(localUrl);
  assert.equal(localConfig.connectionString, localUrl);
  assert.equal(localConfig.ssl, undefined);
});

test("calls only the protected switch with a parameterized value", async () => {
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const outcome = await setChatRollout(config, true, (connectionString) => {
    assert.equal(connectionString, localUrl);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement, parameters) => {
        calls.push({ parameters, statement });
        return statement.includes("private.set_chat_rollout")
          ? { rows: [{ outcome: "everyone_enabled" }] }
          : { rows: [] };
      },
    };
  });
  assert.equal(outcome, "everyone_enabled");
  assert.deepEqual(
    calls.map(({ statement }) => statement.split("\n")[0]),
    [
      "begin",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "select rollout.outcome",
      "commit",
    ],
  );
  assert.deepEqual(calls.at(-2)?.parameters, [true]);
});

test("rolls back an unreadable answer", async () => {
  for (const rows of [
    [],
    [{ outcome: "surprise" }],
    [{ outcome: 1 }],
    [{ outcome: "pilot_only" }, {}],
  ]) {
    const queries: string[] = [];
    await assert.rejects(
      setChatRollout(config, false, () => ({
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement) => {
          queries.push(statement);
          return statement.includes("set_chat_rollout")
            ? { rows }
            : { rows: [] };
        },
      })),
    );
    assert.equal(queries.at(-1), "rollback");
  }
});

test("prints only the outcome", async () => {
  for (const [action, outcome, code, stream] of [
    ["--everyone", "everyone_enabled", 0, "stdout"],
    ["--everyone", "already_everyone", 0, "stdout"],
    ["--pilot-only", "pilot_only", 0, "stdout"],
    ["--pilot-only", "already_pilot_only", 0, "stdout"],
    ["--everyone", "invalid_request", 1, "stderr"],
  ] as const) {
    const output: Record<"stderr" | "stdout", string[]> = {
      stderr: [],
      stdout: [],
    };
    assert.equal(
      await runChatRolloutCli(["--environment", "local", action], {
        loadConfig: () => config,
        setRollout: async (_config, everyone) => {
          assert.equal(everyone, action === "--everyone");
          return outcome;
        },
        stderr: (message) => output.stderr.push(message),
        stdout: (message) => output.stdout.push(message),
      }),
      code,
    );
    assert.deepEqual(output[stream], [`Chat rollout: ${outcome}`]);
  }
});

test("a usage error loads nothing, and a guard refusal maps to fixed output", async () => {
  const output: string[] = [];
  let loads = 0;
  assert.equal(
    await runChatRolloutCli(["--environment", "production"], {
      loadConfig: () => {
        loads += 1;
        throw new Error("must not load");
      },
      setRollout: async () => {
        throw new Error("must not run");
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    2,
  );
  assert.equal(loads, 0);
  assert.match(output[0] ?? "", /^Usage:/u);

  const failures: string[] = [];
  assert.equal(
    await runChatRolloutCli(["--environment", "production", "--everyone"], {
      loadConfig: (environment) => {
        assert.equal(environment, "production");
        throw new Error("owner-secret production guard");
      },
      setRollout: async () => {
        throw new Error("must not run");
      },
      stderr: (message) => failures.push(message),
      stdout: (message) => failures.push(message),
    }),
    1,
  );
  assert.deepEqual(failures, ["Chat rollout change failed."]);
});
