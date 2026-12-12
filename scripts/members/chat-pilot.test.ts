import assert from "node:assert/strict";
import test from "node:test";

import type { MemberBootstrapConfig } from "./bootstrap.js";
import {
  chatPilotClientConfig,
  parseChatPilotArguments,
  runChatPilotCli,
  setChatPilotEnrollment,
} from "./chat-pilot.js";

const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const memberId = "123e4567-e89b-42d3-a456-426614174000";
const config: MemberBootstrapConfig = {
  directUrl: localUrl,
  environment: "local",
};

test("accepts only explicit email, environment and one action", () => {
  assert.deepEqual(
    parseChatPilotArguments([
      "--email",
      "Pilot@Example.COM",
      "--environment",
      "staging",
      "--enroll",
    ]),
    { action: "enroll", email: "pilot@example.com", environment: "staging" },
  );
  assert.deepEqual(
    parseChatPilotArguments([
      "--",
      "--withdraw",
      "--environment",
      "local",
      "--email",
      "pilot@example.com",
    ]),
    { action: "withdraw", email: "pilot@example.com", environment: "local" },
  );
  for (const invalid of [
    [],
    ["--email", "pilot@example.com", "--environment", "local"],
    ["--email", "pilot@example.com", "--enroll"],
    ["--environment", "local", "--enroll"],
    [
      "--email",
      "pilot@example.com",
      "--environment",
      "local",
      "--enroll",
      "--withdraw",
    ],
    [
      "--email",
      "pilot@example.com",
      "--environment",
      "local",
      "--enroll",
      "--enroll",
    ],
    [
      "--email",
      "pilot@example.com",
      "--email",
      "x@example.com",
      "--environment",
      "local",
      "--enroll",
    ],
    ["--email", "pilot@example.com", "--environment", "preview", "--enroll"],
    ["--email", "not an email", "--environment", "local", "--enroll"],
    [
      "--email",
      "pilot@example.com",
      "--environment",
      "local",
      "--enroll",
      "--force",
    ],
    ["--email"],
  ]) {
    assert.equal(parseChatPilotArguments(invalid), undefined);
  }
});

test("accepts production only through the config loader's guard", async () => {
  assert.deepEqual(
    parseChatPilotArguments([
      "--email",
      "pilot@example.com",
      "--environment",
      "production",
      "--withdraw",
    ]),
    {
      action: "withdraw",
      email: "pilot@example.com",
      environment: "production",
    },
  );
  const loads: string[] = [];
  let enrollments = 0;
  const output: string[] = [];
  assert.equal(
    await runChatPilotCli(
      [
        "--email",
        "pilot@example.com",
        "--environment",
        "production",
        "--enroll",
      ],
      {
        loadConfig: (environment) => {
          loads.push(environment);
          throw new Error("production guard refused pilot@example.com");
        },
        setEnrollment: async () => {
          enrollments += 1;
          throw new Error("must not run");
        },
        stderr: (message) => output.push(message),
        stdout: (message) => output.push(message),
      },
    ),
    1,
  );
  assert.deepEqual(loads, ["production"]);
  assert.equal(enrollments, 0);
  assert.deepEqual(output, ["Chat pilot enrollment failed."]);
});

test("uses the reviewed TLS projection only for hosted connections", () => {
  const hostedConfig = chatPilotClientConfig(hostedUrl);
  assert.equal(hostedConfig.application_name, "provena_chat_pilot");
  assert.equal(typeof hostedConfig.ssl, "object");
  const localConfig = chatPilotClientConfig(localUrl);
  assert.equal(localConfig.connectionString, localUrl);
  assert.equal(localConfig.ssl, undefined);
});

test("calls only the protected switch with parameterized values", async () => {
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const result = await setChatPilotEnrollment(
    config,
    " Pilot@Example.com ",
    true,
    (connectionString) => {
      assert.equal(connectionString, localUrl);
      return {
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement, parameters) => {
          calls.push({ parameters, statement });
          return statement.includes("private.set_chat_pilot_enrollment")
            ? { rows: [{ member_id: memberId, outcome: "enrolled" }] }
            : { rows: [] };
        },
      };
    },
  );
  assert.deepEqual(result, { memberId, outcome: "enrolled" });
  assert.deepEqual(
    calls.map(({ statement }) => statement.split("\n")[0]),
    [
      "begin",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "select pilot.outcome, pilot.member_id::text as member_id",
      "commit",
    ],
  );
  assert.deepEqual(calls.at(-2)?.parameters, ["pilot@example.com", true]);
  assert.equal(
    calls.some(({ statement }) => statement.includes("pilot@example.com")),
    false,
  );
});

test("rolls back an unreadable answer and echoes nothing", async () => {
  for (const rows of [
    [],
    [{ member_id: memberId, outcome: "surprise" }],
    [{ member_id: "not-a-uuid", outcome: "enrolled" }],
    [{ member_id: memberId, outcome: "enrolled" }, {}],
  ]) {
    const queries: string[] = [];
    await assert.rejects(
      setChatPilotEnrollment(config, "pilot@example.com", true, () => ({
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement) => {
          queries.push(statement);
          return statement.includes("set_chat_pilot_enrollment")
            ? { rows }
            : { rows: [] };
        },
      })),
    );
    assert.equal(queries.at(-1), "rollback");
  }
});

test("prints the outcome and the Member id, never the email", async () => {
  for (const [action, outcome, code, stream] of [
    ["--enroll", "enrolled", 0, "stdout"],
    ["--enroll", "already_enrolled", 0, "stdout"],
    ["--withdraw", "withdrawn", 0, "stdout"],
    ["--withdraw", "not_enrolled", 0, "stdout"],
    ["--enroll", "member_inactive", 1, "stderr"],
    ["--enroll", "member_not_found", 1, "stderr"],
  ] as const) {
    const output: Record<"stderr" | "stdout", string[]> = {
      stderr: [],
      stdout: [],
    };
    assert.equal(
      await runChatPilotCli(
        ["--email", "pilot@example.com", "--environment", "local", action],
        {
          loadConfig: () => config,
          setEnrollment: async (_config, email, enrolled) => {
            assert.equal(email, "pilot@example.com");
            assert.equal(enrolled, action === "--enroll");
            return {
              memberId: outcome === "member_not_found" ? null : memberId,
              outcome,
            };
          },
          stderr: (message) => output.stderr.push(message),
          stdout: (message) => output.stdout.push(message),
        },
      ),
      code,
    );
    assert.equal(output[stream].length, 1);
    assert.match(output[stream][0] ?? "", new RegExp(`: ${outcome}`, "u"));
    assert.equal(JSON.stringify(output).includes("pilot@example.com"), false);
  }
});

test("maps failures to fixed output without the email or the cause", async () => {
  const output: string[] = [];
  assert.equal(
    await runChatPilotCli(
      ["--email", "pilot@example.com", "--environment", "staging", "--enroll"],
      {
        loadConfig: () => {
          throw new Error("owner-secret pilot@example.com");
        },
        setEnrollment: async () => {
          throw new Error("must not run");
        },
        stderr: (message) => output.push(message),
        stdout: (message) => output.push(message),
      },
    ),
    1,
  );
  assert.deepEqual(output, ["Chat pilot enrollment failed."]);
});
